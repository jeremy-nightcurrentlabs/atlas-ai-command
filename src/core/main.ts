// Starts the core. Run by the desktop app, or directly on a machine with no screen:
//   node src/core/main.ts
// The core runs held to its own folders by Node (lock.cjs). The desktop app starts it that way. Started without, it starts itself once more with it,
// and this first program only waits for the second: so it is the same for a service, a server and somebody who types the line above.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startCore, APP_NAME } from './core.ts';
import { greeting } from './greeting.ts';
import lock from './lock.cjs';
import { defaultDataDir } from './paths.ts';

const dataDir = defaultDataDir(), me = fileURLToPath(import.meta.url);
const held = (process as any).permission ? [] : lock.lockArgs({ program: path.join(path.dirname(me), '..', '..'), data: dataDir });
if (held.length) await new Promise(() => {
  const c = spawn(process.execPath, [...process.execArgv, ...held, me], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  // It ends gently when told to, and also when this program is gone: then the line between them is cut.
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { if (c.connected) c.send('stop'); });
  process.on('message', m => { if (c.connected) c.send(m as any); }); if (process.send) process.on('disconnect', () => { if (c.connected) c.disconnect(); });
  c.on('message', m => { process.send?.(m); });
  c.on('error', e => { console.error(`${APP_NAME} could not start: ${e.message}`); process.exit(1); });
  c.on('exit', code => process.exit(code ?? 1));
});
// Whoever listened may be gone before the core has finished: what it still says must not end it half way.
for (const s of [process.stdout, process.stderr]) s.on('error', () => { /* nobody reads it any more */ });
// A fault in one request must be logged, not end the whole program.
process.on('unhandledRejection', e => console.error('unexpected fault:', e instanceof Error ? e.message : e));
try {
  // The desktop app that started this core can also start it again, after an update. A core started another way has nobody to do that.
  const desktop = process.send && process.env.ATLAS_DESKTOP === '1' ? (m: object) => { process.send!(m); } : undefined;
  const core = await startCore({ dataDir, updates: { desktop }, port: process.env.ATLAS_PORT ? Number(process.env.ATLAS_PORT) : undefined, quiet: process.env.ATLAS_GREETING === '1' });
  // One line the desktop app reads to find the address. The token is not printed.
  if (process.env.ATLAS_GREETING !== '1') console.log(`ATLAS_READY ${JSON.stringify({ url: core.url, tokenFile: core.paths.token })}`);
  if (process.env.ATLAS_GREETING === '1') console.log(greeting(core.url, core.token, core.paths.token, os.userInfo().username, os.hostname(), !!process.stdout.isTTY));
  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    await core.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('message', m => { if (m === 'stop') stop(); });
  process.on('disconnect', stop);
  // The Windows background service has no message channel: it asks for a gentle stop by closing this
  // program's input. Only the service program holds the other end, so nobody else can send it.
  if (process.env.ATLAS_STOP_ON_STDIN === '1') { process.stdin.on('end', stop); process.stdin.on('close', stop); process.stdin.on('error', stop); process.stdin.resume(); }
} catch (e) {
  if ((e as any).code === 'ALREADY_RUNNING') {
    console.log(`ATLAS_ALREADY_RUNNING ${JSON.stringify({ dataDir })}`);
    process.exit(3);
  }
  console.error(`${APP_NAME} could not start: ${(e as Error).message}`);
  process.exit(1);
}
