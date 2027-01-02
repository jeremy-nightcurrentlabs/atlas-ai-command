// Where the Electron of the project folder is, for the two closed rooms (try-page.ts and proof/marker.ts).
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from './rooms/fs.ts';

/** null: it is not there. Merely asking the package for it would fetch over 100 MB when it is missing, in the middle of a check, and the lock around Atlas refuses that. */
export function electronHere(): string | null {
  try {
    const req = createRequire(import.meta.url), at = path.dirname(req.resolve('electron/package.json'));
    if (!process.env.ELECTRON_OVERRIDE_DIST_PATH && !fs.existsSync(path.join(at, 'dist', fs.readFileSync(path.join(at, 'path.txt'), 'utf8')))) return null;
    const exe = req('electron') as unknown; return typeof exe === 'string' && fs.existsSync(exe) ? exe : null;
  } catch { return null; }
}
