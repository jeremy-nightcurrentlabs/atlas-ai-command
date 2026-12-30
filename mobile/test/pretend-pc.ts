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
// Beside the door, on this computer only: a new code, a code for the owner's phone, a question that waits, and the list.
const side = http.createServer((req, res) => {
  if (req.url === '/code') return void res.end(rig.core.people.invite({ name: 'Sam' }).code);
  if (req.url === '/phone') return void res.end(rig.core.parts.phones.newCode('Trial phone').code);
  if (req.url === '/question') { void rig.core.tools.call({ id: 'trial', name: 'trial', args: {} }, { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal }); return void res.end('asked'); }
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
