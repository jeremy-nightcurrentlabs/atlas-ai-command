// The owner's phone, for the screens on this PC: making a code, and the list of phones. The rules are in ../phones.ts,
// and the phone itself comes in through the door (../door.ts).
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import { Phones } from '../phones.ts';
import type { Job } from '../jobs.ts';

const live: { core: Core; stop(): void }[] = [];

function install({ core, routes, readJson, pin, changed }: PartDeps) {
  const phones = core.parts.phones = new Phones(core, routes);
  phones.on('change', changed);
  core.safety.phones = () => phones.list().map(p => p.name);
  routes['GET /api/phones'] = () => phones.view();
  routes['POST /api/phones/code'] = async req => { pin(req); return phones.newCode((await readJson(req)).name); };
  routes['POST /api/phones/code/cancel'] = () => { phones.dropCode(); return phones.view(); };
  // Does the firewall of this PC let a phone in? The same question, and the same way to change it, as for linking PCs.
  routes['GET /api/phones/wall'] = async () => { const d = core.door.status(); return { wall: d.open ? await core.linking.walls(d.address, d.port).catch(() => null) : null }; };
  // Taking a phone away needs no PIN: it only makes things safer.
  routes['DELETE /api/phones/([0-9a-f]{12})'] = (_req, _res, _u, m) => { phones.remove(m[1]); return phones.view(); };
  // Open phones hear that something changed, at most about once a second, and then ask what it is.
  let timer: NodeJS.Timeout | null = null;
  const tell = () => { timer ??= setTimeout(() => { timer = null; core.door.tellPhones(); }, 700).unref(); };
  const heard: [NodeJS.EventEmitter, string][] = [[core.tools, 'change'], [core.jobs, 'job'], [core.jobs, 'finished'], [core.ownerSwitch, 'change']];
  for (const [e, name] of heard) e.on(name, tell);
  phones.on('news', tell);
  const ended = (job: Job) => phones.worked(job);
  core.jobs.on('finished', ended);
  live.push({ core, stop() { core.jobs.off('finished', ended); phones.off('news', tell); for (const [e, name] of heard) e.off(name, tell); if (timer) clearTimeout(timer); } });
}

export const part: Part = {
  name: 'phones', install,
  state: () => ({ count: (live.at(-1)?.core.parts.phones as Phones | undefined)?.list().length ?? 0 }),
  stop() { for (let i = live.length - 1; i >= 0; i--) if (live[i].core.jobs.closing) { live[i].stop(); live.splice(i, 1); } },
};
