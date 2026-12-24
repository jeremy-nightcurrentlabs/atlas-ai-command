// How well does a model settle disputes between a check and a page? The right answers are known (disputes.ts).
//   node tools/proof/settle.ts --server http://127.0.0.1:8080/v1 [--model name] [--each 12] [--at-once 6] [--room 12000] [--seed 1] [--think] [--out settle.jsonl]
//   node tools/proof/settle.ts --ask folder    writes the questions as files 1.txt, 2.txt ...; put the answers there as 1.answer.txt ... and give --read folder
//   node tools/proof/settle.ts --show 3        prints what a model would be asked, and asks nobody
// --each: how many of each kind (check, work, open), spread over the jobs. Without it all of them.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { DISPUTES } from './disputes.ts';
import { TASKS, work, brokenWork } from './tasks.ts';
import { settlePrompt, settled, type Dispute } from '../../src/core/proof/exam.ts';
import { makeMarker } from '../../src/core/proof/marker.ts';

const { values: a } = parseArgs({ options: { server: { type: 'string' }, model: { type: 'string' }, each: { type: 'string' }, 'at-once': { type: 'string', default: '6' }, room: { type: 'string', default: '12000' }, seed: { type: 'string', default: '1' }, think: { type: 'boolean', default: false }, out: { type: 'string', default: 'settle.jsonl' }, show: { type: 'string' }, ask: { type: 'string' }, read: { type: 'string' } } });
const kinds = ['check', 'work', 'open'] as const, each = a.each ? Number(a.each) : Infinity, most = Math.max(1, Number(a['at-once']));
// A fixed mix: the same seed always gives the same disputes and the same A and B.
let s = Number(a.seed) >>> 0 || 1; const random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
const mixed = DISPUTES.map(d => ({ d, k: random() })).sort((x, y) => x.k - y.k).map(x => x.d), picked = kinds.flatMap(k => mixed.filter(d => d.who === k).slice(0, each));
if (!a.server && !a.show && !a.ask && !a.read) { console.error('Give --server, or --ask and --read, or --show to look at the questions.'); process.exit(2); }

const marker = makeMarker(), tally = { check: [0, 0], work: [0, 0], open: [0, 0] } as Record<typeof kinds[number], [kept: number, of: number]>;
let shown = 0, file = 0; if (a.ask) fs.mkdirSync(a.ask, { recursive: true }); if (!a.show && !a.ask) fs.writeFileSync(a.out!, '');
for (const t of TASKS) {
  const mine = picked.filter(d => d.task === t.id);
  // A check keeps its own number here: in one job two disputes can be about the same truth check.
  const l: { who: typeof kinds[number]; dispute: Dispute }[] = [];
  for (const [i, d] of mine.entries()) {
    const check = { ...d.check, id: 'd' + i }, r = await marker.mark({ work: d.work === 'right' ? work(t) : brokenWork(t, t.broken[d.work]), names: t.plan.names, checks: [check] }), m = r.checks[0];
    if (m.ok) { console.log(`${t.id}: "${d.check.says}" passes now, left out`); continue; }
    l.push({ who: d.who, dispute: { check, at: Math.min(m.at ?? check.steps.length - 1, check.steps.length - 1), saw: m.saw ?? m.why ?? '' } });
  }
  for (let i = 0; i < l.length; i += most) {
    const part = l.slice(i, i + most), ds = part.map(x => x.dispute), flip = ds.map(() => random() < 0.5), prompt = settlePrompt(t.plan, ds, flip);
    if (a.show) { if (shown++ < Number(a.show)) console.log(prompt.map(m => m.content).join('\n\n') + `\n\nRIGHT: ${part.map((x, j) => (x.who === 'open' ? 'open' : (x.who === 'check') !== flip[j] ? 'A' : 'B')).join(', ')}\n${'='.repeat(60)}`); continue; }
    file++; if (a.ask) { fs.writeFileSync(`${a.ask}/${file}.txt`, prompt.map(m => m.content).join('\n\n')); continue; }
    const from = Date.now(); let j: any;
    if (a.read && fs.readFileSync(`${a.read}/${file}.txt`, 'utf8') !== prompt.map(m => m.content).join('\n\n')) throw new Error(`question ${file} is not the one that was answered: use the same settings and the same version as for --ask`);
    if (a.read) j = { choices: [{ message: { content: fs.readFileSync(`${a.read}/${file}.answer.txt`, 'utf8') } }] };
    else { const res = await fetch(a.server + '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20 * 60_000),
      body: JSON.stringify({ messages: prompt, ...(a.model ? { model: a.model } : {}), max_tokens: Number(a.room), temperature: 0.2, seed: Number(a.seed), chat_template_kwargs: { enable_thinking: a.think } }) });
    if (!res.ok) throw new Error(`the model's server said ${res.status}: ${(await res.text()).slice(0, 300)}`);
    j = await res.json(); }
    const text = String(j.choices?.[0]?.message?.content ?? ''), said = settled(text, ds, flip), yes = { has: (id: string) => said.get(id) === 'check' };
    for (const x of part) { const kept = yes.has(x.dispute.check.id); tally[x.who][1]++; if (kept) tally[x.who][0]++; }
    fs.appendFileSync(a.out!, JSON.stringify({ task: t.id, ms: Date.now() - from, cut: j.choices?.[0]?.finish_reason === 'length', tokens: j.usage?.completion_tokens, flip, cases: part.map(x => ({ who: x.who, says: x.dispute.check.says, saw: x.dispute.saw, said: said.get(x.dispute.check.id) ?? 'nothing', kept: yes.has(x.dispute.check.id) })), text }) + '\n');
    console.log(`${t.id}: ${part.map(x => `${x.who} ${yes.has(x.dispute.check.id) ? 'kept' : 'thrown out'}`).join(', ')} (${Math.round((Date.now() - from) / 1000)} s)`);
  }
}
if (!a.show && !a.ask) console.log(`\nRight checks kept: ${tally.check.join(' of ')}\nWrong checks thrown out: ${tally.work[1] - tally.work[0]} of ${tally.work[1]}\nChecks the plan leaves open thrown out: ${tally.open[1] - tally.open[0]} of ${tally.open[1]}`);
await marker.close(); process.exit(0);
