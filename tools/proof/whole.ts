// Atlas Proof from a wish in one sentence to the finished file, with a real model: the plan, the exam, the tries and the card, in a
// core of its own with an empty data folder. Nobody corrects the plan, so this is the hardest way to use it.
//   node tools/proof/whole.ts --model C:\models\worker.gguf --out whole-run ["a wish" ...]
// Close Atlas first, so that the graphics card is free. Every file, card and picture ends up in the --out folder.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { startCore } from '../../src/core/core.ts';

const { values: a, positionals } = parseArgs({ allowPositionals: true, options: { model: { type: 'string' }, examiner: { type: 'string' }, out: { type: 'string', default: 'proof-whole' }, tries: { type: 'string', default: '6' }, hours: { type: 'string', default: '0.5' } } });
if (!a.model || !fs.existsSync(a.model)) { console.error('Say which model file to use: --model <file>'); process.exit(2); }
const wishes = positionals.length ? positionals : [
  'make me a snake game',
  'A game where I steer a paddle with the arrow keys and bounce a ball to break bricks. Show the score and the lives.',
  'a memory game with sixteen cards, count the moves and tell me when I won',
  'a budget planner: I add what I spend with a category, see the total and how much is left of my budget, and can delete a line',
];
const out = path.resolve(a.out); fs.mkdirSync(out, { recursive: true });
const core = await startCore({ dataDir: path.join(out, 'data'), port: 0, quiet: true }), call = async (p: string, body?: unknown) => {
  const r = await fetch(core.url + '/api/proof' + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
  return /json/.test(r.headers.get('content-type') ?? '') && !/\/(work|file|picture)$/.test(p) ? r.json() : Buffer.from(await r.arrayBuffer());
};
const add = (file: string) => core.brains.list().find(b => b.row.config.modelPath === path.resolve(file))?.row.id ?? core.brains.add({ name: path.basename(file, '.gguf'), kind: 'builtin-text', config: { modelPath: path.resolve(file) } as any }).row.id;
const worker = add(a.model), examiner = a.examiner ? add(a.examiner) : worker;
const until = async (id: string, ends: string[]) => { let said = ''; for (;;) { const v: any = await call('/' + id), now = v.doing?.what ?? v.state; if (now !== said) console.log(`  ${new Date().toISOString().slice(11, 19)} ${said = now}`); if (ends.includes(v.state) && !v.doing) return v; await new Promise(r => setTimeout(r, 1500)); } };
const END = ['done', 'almost', 'stopped', 'failed'];
try {
  for (const [i, wish] of wishes.entries()) {
    console.log(`\n${i + 1}. ${wish}`);
    const at = Date.now(), { id }: any = await call('', { ask: wish, plannerId: worker });
    let v = await until(id, ['agree', ...END]);
    if (v.state === 'agree') { await call(`/${id}/agree`, { plan: v.plan, worker, examiner, tries: Number(a.tries), hours: Number(a.hours) }); v = await until(id, END); }
    const name = path.join(out, String(i + 1));
    fs.writeFileSync(name + '.json', JSON.stringify(v, null, 1));
    for (const [what, end] of [['work', v.plan?.kind === 'functions' ? '.js' : '.html'], ['picture', '.png'], ['file', '.atlasproof']]) await call(`/${id}/${what}`).then((b: any) => fs.writeFileSync(name + end, b), () => { /* there is none */ });
    console.log(`  ${v.state}, ${v.notes.length} tries, ${Math.round((Date.now() - at) / 60_000)} minutes${v.trouble ? `. ${v.trouble}` : ''}`);
  }
} finally { await core.stop(); }
process.exit(0);
