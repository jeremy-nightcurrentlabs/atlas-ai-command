// An Atlas with stand-in engines and an open door, for trying the phone apps against. Nothing real is loaded.
//   node test/pretend-pc.ts [address]     prints one line of JSON: the link, a code, and what the app asked for
// The address is one of this computer's own private addresses. Without it, the first one is taken.
import http from 'node:http';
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
// Beside the door, on this computer only: a new code, and the list.
const side = http.createServer((req, res) => {
  if (req.url === '/code') return void res.end(rig.core.people.invite({ name: 'Sam' }).code);
  res.end(JSON.stringify(asked));
});
side.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ link, side: (side.address() as any).port })));
const end = async () => { side.close(); await rig.close(); process.exit(0); };
process.on('SIGTERM', end); process.on('SIGINT', end);
