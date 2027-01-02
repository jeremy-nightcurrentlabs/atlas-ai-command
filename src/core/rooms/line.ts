// A thread of the core that keeps the line to the helpers of the folders. Most file work of Atlas waits for its answer on the spot, and a
// program cannot wait for another one that way by itself: the core stands still, this thread asks the helper, and wakes the core up again.
// Node lets a thread read everything, so nothing here opens a file: it only passes on what was asked.
import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workerData, type MessagePort } from 'node:worker_threads';
import type { Answer, Ask, Order } from './said.ts';

const { port, bell } = workerData as { port: MessagePort; bell: Int32Array };
// eslint-disable-next-line unicorn/relative-url-style -- the npm package finds files of the core by the ./ (tools/installer/npm-pack.ts)
const HELPER = fileURLToPath(new URL('./helper.ts', import.meta.url));
type Room = { flags: string[]; kind: string; root: string; child: ChildProcess | null; open: Map<number, { ask: Ask; wait: boolean }> };
const rooms = new Map<string, Room>();

function tell(a: Answer, wait: boolean) { port.postMessage({ a, wait }); if (wait) { Atomics.store(bell, 0, 1); Atomics.notify(bell, 0); } }
const gone = (id: number, why: string): Answer => ({ id, ok: false, error: { message: `EACCES: permission denied, ${why}`, code: 'EACCES', errno: -13 } });
function start(r: Room): ChildProcess {
  const env = { ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
  const c = fork(HELPER, [r.kind, r.root], { execPath: process.execPath, execArgv: ['--permission', ...r.flags], env, cwd: path.dirname(process.execPath), serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true } as any);
  c.on('message', (a: Answer) => { const o = r.open.get(a.id); r.open.delete(a.id); if (o) tell(a, o.wait); });
  const ended = () => { if (r.child !== c) return; r.child = null; for (const [id, o] of r.open) tell(gone(id, 'the helper of this folder ended'), o.wait); r.open.clear(); };
  c.on('error', ended); c.on('exit', ended);
  return c;
}
port.on('message', (o: Order) => {
  if ('open' in o) { rooms.set(o.open, { flags: o.flags, kind: o.kind, root: o.root, child: null, open: new Map() }); return; }
  if ('close' in o) {
    const r = rooms.get(o.close); rooms.delete(o.close);
    if (r) { const c = r.child; r.child = null; for (const [id, x] of r.open) tell(gone(id, 'this folder was taken back'), x.wait); r.open.clear(); c?.kill(); }
    return;
  }
  const r = rooms.get(o.room); if (!r) { tell(gone(o.ask.id, 'this folder is not open'), o.wait); return; }
  r.child ??= start(r); r.open.set(o.ask.id, { ask: o.ask, wait: o.wait });
  try { r.child.send(o.ask, e => { if (e && r.open.delete(o.ask.id)) tell(gone(o.ask.id, 'the helper of this folder ended'), o.wait); }); } catch { if (r.open.delete(o.ask.id)) tell(gone(o.ask.id, 'the helper of this folder ended'), o.wait); }
});
