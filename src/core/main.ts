// Starts the core. Run by the desktop app, or directly on a machine with no screen:
//   node src/core/main.ts
import { startCore, APP_NAME } from './core.ts';
import { defaultDataDir } from './paths.ts';

const dataDir = defaultDataDir();
// A fault in one request must be logged, not end the whole program.
process.on('unhandledRejection', e => console.error('unexpected fault:', e instanceof Error ? e.message : e));
try {
  const core = await startCore({ dataDir, port: process.env.ATLAS_PORT ? Number(process.env.ATLAS_PORT) : undefined });
  // One line the desktop app reads to find the address. The token is not printed.
  console.log(`ATLAS_READY ${JSON.stringify({ url: core.url, tokenFile: core.paths.token })}`);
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
} catch (e) {
  if ((e as any).code === 'ALREADY_RUNNING') {
    console.log(`ATLAS_ALREADY_RUNNING ${JSON.stringify({ dataDir })}`);
    process.exit(3);
  }
  console.error(`${APP_NAME} could not start: ${(e as Error).message}`);
  process.exit(1);
}
