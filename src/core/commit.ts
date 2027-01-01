// How much memory Windows can still promise to programs: ordinary memory and its page file together, less what is promised already.
// An engine that locks a big model in ordinary memory needs all of it promised at once. With nothing left, other programs fail, even while
// plenty of ordinary memory shows as free. Linux and macOS do not keep this account so strictly, so it is not asked for there.
// A page file that Windows manages can still grow, but that is not counted: it can be too slow, and programs that ask meanwhile get an error
// (learn.microsoft.com, "Memory allocation errors can be caused by slow page file growth").
import { execFile } from 'node:child_process';
import { POWERSHELL } from './startup.ts';

/** What Windows answers, in MB. 0 when it makes no sense: the careful way is taken then. */
export const readCommit = (out: string): number => { const kb = out.trim(); return /^\d{1,15}$/.test(kb) ? Math.floor(Number(kb) / 1024) : 0; };

/** In MB. Undefined where it does not matter, 0 when Windows did not say. */
export const commitFreeMb = (): Promise<number | undefined> => process.platform === 'win32'
  ? new Promise(resolve => { execFile(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory'], { windowsHide: true, timeout: 8000 }, (e, out) => { resolve(e ? 0 : readCommit(String(out))); }); })
  : Promise.resolve(undefined);
