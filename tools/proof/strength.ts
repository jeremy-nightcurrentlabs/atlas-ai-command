// How many small faults do the hand-written truth checks notice? Takes the right solution of every job, breaks copies of it the way
// src/core/proof/strength.ts does after a real proof, and says what was noticed and what was not. Nothing here needs a model.
//   xvfb-run -a node tools/proof/strength.ts [--missed file] [job ids]      --missed: writes every fault that was not noticed, to look at by hand
import fs from 'node:fs';
import { TASKS, work } from './tasks.ts';
import { makeMarker } from '../../src/core/proof/marker.ts';
import { print } from '../../src/core/proof/exam.ts';
import { FAULTS, measure } from '../../src/core/proof/strength.ts';

const only = process.argv.slice(2), at = only.indexOf('--missed'), file = at < 0 ? '' : only.splice(at, 2)[1], marker = makeMarker(), can = await marker.can();
if (!can.can) { console.log(`The test room cannot be used here: ${can.why}`); process.exit(2); }
const kinds: Record<string, { made: number; noticed: number }> = {}, sum = { made: 0, noticed: 0, late: 0 };
const cut = (s: string) => s.replace(/\s+/g, ' ');
for (const t of TASKS) {
  if (only.length && !only.includes(t.id)) continue;
  const w = work(t), from = Date.now(); let late = 0;
  const s = await measure({ work: w, names: t.plan.names, checks: t.truth, marker, seed: print(w), onCopy: c => {
    if (c.noticed === undefined) { late++; return; }
    const k = kinds[c.fault.kind] ??= { made: 0, noticed: 0 }; k.made++; if (c.noticed) { k.noticed++; return; }
    if (file) fs.appendFileSync(file, JSON.stringify({ task: t.id, kind: c.fault.kind, was: cut(w.content.slice(c.fault.at, c.fault.end)), now: c.fault.to, around: cut(w.content.slice(Math.max(0, c.fault.at - 90), c.fault.at)) + ' >>>' + cut(w.content.slice(c.fault.at, c.fault.end)) + '<<< ' + cut(w.content.slice(c.fault.end, c.fault.end + 60)) }) + '\n');
  } });
  if (s) { sum.made += s.made; sum.noticed += s.noticed; } sum.late += late;
  console.log(`${t.id} (${t.plan.kind}, ${t.truth.length} checks): ${s ? `noticed ${s.noticed} of ${s.made}` : 'not measured'}${late ? `, ${late} not finished in time` : ''}, ${((Date.now() - from) / 1000).toFixed(1)} s`);
}
await marker.close();
for (const [k, n] of Object.entries(kinds)) console.log(`  ${FAULTS[k as keyof typeof FAULTS]}: noticed ${n.noticed} of ${n.made}`);
console.log(`All together: noticed ${sum.noticed} of ${sum.made}, ${sum.late} not finished in time`);
process.exit(0);
