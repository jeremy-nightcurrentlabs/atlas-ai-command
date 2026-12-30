// An Atlas with stand-in engines and an open door, for trying the phone apps against. Nothing real is loaded.
//   node test/pretend-pc.ts [address]     prints one line of JSON: the link, a code, and what the app asked for
// The address is one of this computer's own private addresses. Without it, the first one is taken.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeRig } from '../../test/helpers.ts';
import { privateAddresses, type NetAddress } from '../../src/core/door.ts';

const all = privateAddresses(), address = process.argv[2] ?? (all.find(a => !a.inside) ?? all[0])?.address;
if (!address) { console.error('This computer has no private network address.'); process.exit(1); }
const own: NetAddress = { address, name: 'Tailscale', kind: 'tailscale', words: 'for the trial' };

const rig = await makeRig(), door = rig.core.door;
door.nets = () => [own];
const { link, problem } = await door.set({ mode: 'tailscale' });
if (!link) { console.error(problem); process.exit(1); }
// What reached the door, so that a trial can see that it was really the app.
const asked: string[] = [];
const handle = (door as any).handle.bind(door);
(door as any).handle = (req: http.IncomingMessage, res: http.ServerResponse, at: unknown) => { asked.push(`${req.method} ${req.url}`); return handle(req, res, at); };
// A tool that needs the owner's yes, for trying the owner's own phone.
let used = 0;
rig.core.tools.register({ name: 'trial', title: 'Run a command in a workspace', description: 'For the trial.', group: 'Trial', risk: 'run', usual: 'ask', parameters: { type: 'object', properties: {} }, summary: () => 'npm test', run: async () => String(++used) });
// An answer such as real models write: with a heading, bold words, a list, a table and code. "use write_out {}" gives it.
const answer = ['', '', '## Herbs for a balcony', '', 'These three do well, even in **small pots**:', '', '1. **Basil** wants the most sun', '2. **Chives** come back every year', '3. **Mint** needs a pot of its own', '',
  '| Herb | Sun |', '|---|---|', '| Basil | 6 hours |', '| Mint | 3 hours |', '', 'To water them by itself, run `water.py`:', '', '```python', 'for pot in pots:', '    water(pot, ml=200)', '```'].join('\n');
rig.core.tools.register({ name: 'write_out', title: 'Write an answer', description: 'For the trial.', group: 'Trial', risk: 'look', usual: 'allow', everyone: true, parameters: { type: 'object', properties: {} }, summary: () => 'Write an answer', run: async () => answer });
// Beside the door, on this computer only: a new code, a code for the owner's phone, a question that waits, and the list.
const side = http.createServer((req, res) => {
  if (req.url === '/code') return void res.end(rig.core.people.invite({ name: 'Sam' }).code);
  if (req.url === '/phone') return void res.end(rig.core.parts.phones.newCode('Trial phone').code);
  if (req.url === '/question') { void rig.core.tools.call({ id: 'trial', name: 'trial', args: {} }, { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal }); return void res.end('asked'); }
  // The question is answered on the PC itself, not on the phone.
  if (req.url === '/no') { const all = rig.core.tools.approvals(); for (const a of all) rig.core.tools.answer(a.id, false); return void res.end(String(all.length)); }
  // As if a long answer had just ended. Real ones count only after 15 seconds.
  if (req.url === '/finished') { (rig.core.parts.phones as any).happened('trial', 'Herbs for a balcony', true); return void res.end('said'); }
  // The same PC at home: on a plain home network, encrypted with a certificate of its own, and without Tailscale. Each call makes a new
  // certificate, so the second one is as if another computer had taken the place of the PC.
  if (req.url === '/home') { own.kind = 'home'; own.name = 'Wi-Fi'; void (async () => {
    await door.set({ mode: 'off' }); fs.rmSync(path.join(rig.core.paths.root, 'door-cert.json'), { force: true });
    const s = await door.set({ mode: 'address', address, encrypt: true }); res.end(s.encrypted && !s.problem ? s.webLink : `failed: ${s.problem}`);
  })(); return; }
  if (req.url === '/used') return void res.end(String(used));
  res.end(JSON.stringify(asked));
});
side.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ link, side: (side.address() as any).port })));
const end = async () => { side.close(); await rig.close(); process.exit(0); };
process.on('SIGTERM', end); process.on('SIGINT', end);
