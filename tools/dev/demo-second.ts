// The second opinion (src/core/parts/online-review.ts) without any real model: a small project, a pretend coder that makes a fault, and a
// pretend stronger model "on the internet" that finds it. Ask for anything in the workspace "Tip calculator".
//   node tools/dev/demo-second.ts [port]     ATLAS_DEMO_PIN=480215: a PIN is set     ATLAS_DEMO_SAY=good: it finds nothing; fail: no answer
//   ATLAS_DEMO_BACKUP=1: "Coder 7B" is the primary model and "Large 24B", also on this PC, the backup
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { startCore } from '../../src/core/core.ts';
import { FakeGpu, MeteredSupervisor, tmpDir } from '../../test/helpers.ts';

os.hostname = () => 'Home PC';
const TIP = 'export function tip(bill) {\n  return bill * 0.15;\n}\n\nexport function share(bill, people) {\n  return bill / people;\n}\n';
const SAID = {
  verdict: 'problems',
  summary: 'The tip is right for whole amounts. With zero people the share is wrong, and cents are not rounded.',
  requests: [{ what: 'Work out the tip', ok: true }, { what: 'Share the bill between people', ok: false, why: 'Zero people is not handled' }],
  findings: [
    { title: 'Sharing between zero people gives Infinity', file: 'tip.js', quote: '  return bill / people;', why: 'The screen shows "Infinity" when the field for the people is empty.', how: 'Give back the whole bill when there is nobody to share with.', weight: 'breaks', edits: [{ file: 'tip.js', old: '  return bill / people;', new: '  return people > 0 ? bill / people : bill;' }] },
    { title: 'Amounts have too many digits', file: 'tip.js', quote: '  return bill * 0.15;', why: 'A bill of 33.33 gives 4.9995.', how: 'Round to whole cents.', weight: 'wrong' },
    { title: 'The tax is counted twice', file: 'tax.js', quote: 'addTax(addTax(bill))', why: 'It is added in two places.', how: 'Add it once.', weight: 'risk' },
  ],
};
const say = process.env.ATLAS_DEMO_SAY;
const words = say === 'good' ? { verdict: 'good', summary: 'It does what was asked for, and the tests cover it.', findings: [] } : SAID;

const server = http.createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const b = JSON.parse(raw || '{}');
  await new Promise(r => setTimeout(r, 900));
  if (req.url === '/api/chat') {
    await new Promise(r => setTimeout(r, 2500));
    if (say === 'fail') return void res.writeHead(400).end('{}');
    return void res.end(JSON.stringify({ message: { content: JSON.stringify(words) }, done: true, done_reason: 'stop', prompt_eval_count: 2100, eval_count: 1400 }) + '\n');
  }
  const said = (b.messages ?? []).map((m: any) => String(m.content ?? ''));
  const send = (delta: object, end: string) => res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: end }] })}\n\ndata: [DONE]\n\n`);
  if (said[0]?.startsWith('You give a second opinion')) return void send({ content: JSON.stringify(words) }, 'stop');
  const used = (b.messages ?? []).filter((m: any) => m.role === 'tool').length;
  const again = said.some((t: string) => /Round to whole cents/.test(t));
  const file = again ? [{ path: 'tip.js', content: TIP.replace('bill * 0.15', 'Math.round(bill * 15) / 100').replace('bill / people', 'people > 0 ? bill / people : bill') }] : [{ path: 'tip.js', content: TIP }, { path: 'guests.csv', content: 'name,share\nAda,12\n' }];
  if (b.tools && used < file.length) return void send({ tool_calls: [{ index: 0, id: `c${used}`, type: 'function', function: { name: 'write_file', arguments: JSON.stringify(file[used]) } }] }, 'tool_calls');
  send({ content: again ? 'The share now works with zero people, and amounts are rounded to cents.' : 'The tip calculator is ready. It works out the tip and shares the bill.' }, 'stop');
});
await new Promise<void>(r => { server.listen(0, '127.0.0.1', () => r()); });
const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const gpu = new FakeGpu(16_000);
const core = await startCore({ dataDir: tmpDir('demo-second'), port: Number(process.argv[2]) || 47_641, gpu, supervisor: new MeteredSupervisor(gpu), quiet: true });
core.store.setSetting('setup.done', true);
core.tools.unregister('try_page');
core.safety.set({ reach: 'internet' });
core.brains.add({ name: 'Coder 7B', kind: 'openai', config: { url: `${at}/v1`, model: 'coder-7b' } });
core.brains.add({ name: 'Big Model', kind: 'ollama', config: { url: at, model: 'big:cloud', price: { in: 3, out: 15 } } });
if (process.env.ATLAS_DEMO_BACKUP) {
  const large = core.brains.add({ name: 'Large 24B', kind: 'openai', config: { url: `${at}/v1`, model: 'large-24b' } }).row.id;
  core.store.setSetting('coding.models', { primary: core.brains.list().find(b => b.row.name === 'Coder 7B')!.row.id, backup: large });
}
const folder = path.join(tmpDir('demo-second-work'), 'tips');
fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, 'README.md'), '# Tips\n\nA small calculator for tips.\n');
fs.writeFileSync(path.join(folder, 'page.js'), "import { tip } from './tip.js';\n\ndocument.title = String(tip(20));\n");
core.workspaces.add(folder, true, 'Tip calculator');
core.tools.on('ask', (id: string) => { setImmediate(() => { core.tools.answer(id, true, false, false, true); }); });
if (process.env.ATLAS_DEMO_PIN) core.safety.setPin(process.env.ATLAS_DEMO_PIN);
console.log(`DEMO ${core.url}/?token=${core.token}`);
process.on('SIGINT', () => { void core.stop().then(() => process.exit(0)); });
