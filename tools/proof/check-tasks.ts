// Tries the experiment's own jobs in the real test room: every right solution must pass every truth check and all the basics,
// and every broken one must fail at least one truth check. Nothing here needs a model.
//   xvfb-run -a node tools/proof/check-tasks.ts [job ids]      (no xvfb-run on a PC with a screen)
import { TASKS, work, brokenWork, faults } from './tasks.ts';
import { makeMarker } from '../../src/core/proof/marker.ts';
import { LIMITS, NAME } from '../../src/core/proof/types.ts';

const only = process.argv.slice(2), marker = makeMarker();
const can = await marker.can();
if (!can.can) { console.log(`The test room cannot be used here: ${can.why}`); process.exit(2); }
let bad = 0, seen = 0;
for (const t of TASKS) {
  if (only.length && !only.includes(t.id)) continue;
  const say = (m: string) => { bad++; console.log(`${t.id}: ${m}`); };
  if (t.plan.done.length > LIMITS.done || t.plan.names.length > LIMITS.names || t.truth.length > LIMITS.checks) say('too long for the limits');
  if (t.plan.names.some(n => !NAME.test(n.name))) say('a name is not allowed');
  for (const c of t.truth) if (c.steps.length > LIMITS.steps) say(`too many steps: ${c.says}`);
  const mark = async (w: ReturnType<typeof work>) => { seen++; return marker.mark({ work: w, names: t.plan.names, checks: t.truth }); };
  const r = await mark(work(t));
  for (const f of faults(t, r)) say(`the right solution fails: ${f}`);
  for (const b of t.broken) {
    const q = await mark(brokenWork(t, b)), fails = faults(t, q);
    if (!fails.length) say(`NOT CAUGHT: ${b.what}`);
    else console.log(`${t.id}: "${b.what}" caught by ${fails.length}: ${fails[0]}`);
  }
}
await marker.close();
console.log(`${seen} pieces of work marked, ${bad} problems`);
process.exit(bad ? 1 : 0);
