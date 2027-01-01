// Shows something of a workspace outside Atlas: a file in the computer's own file window, or a finished web page in the person's browser.
// Always a fixed program of the system with one full path that was checked before (Workspaces.toShow and toOpen). Showing never runs what it shows.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { inServiceMode } from './startup.ts';

export type Outside = { program: string; args: string[]; verbatim?: boolean };
/** Quoted as a whole, because Explorer also parts its words at commas. A Windows name never has a quote in it. A whole drive ends in a backslash, which would hide the last quote. */
const quoted = (p: string) => (/^[a-z]:\\$/i.test(p) ? p : `"${p}"`);
const explorer = (arg: string): Outside => ({ program: path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), args: [arg], verbatim: true });

/** The file window, with the file chosen in it where the system can do that. */
export function showCommand(target: string, folder: boolean, platform: NodeJS.Platform = process.platform): Outside {
  if (platform === 'win32') return explorer(folder ? quoted(target) : `/select,${quoted(target)}`);
  // On a Mac a folder can be a program (.app), so it is pointed out and never opened.
  if (platform === 'darwin') return { program: 'open', args: ['-R', target] };
  return { program: 'xdg-open', args: [folder ? target : path.posix.dirname(target)] };
}
/** The program this computer opens web pages with. Only for a path that toOpen gave. */
export function pageCommand(page: string, platform: NodeJS.Platform = process.platform): Outside {
  if (!/\.html?$/i.test(page)) throw new Error('Only web pages are opened this way');
  return platform === 'win32' ? explorer(quoted(page)) : { program: platform === 'darwin' ? 'open' : 'xdg-open', args: [page] };
}
/** false: no window could be opened, for example because Atlas runs as a background service, which has no screen. */
export function startOutside(c: Outside): Promise<boolean> {
  if (process.env.ATLAS_NO_OPEN || inServiceMode()) return Promise.resolve(false);
  return new Promise(resolve => {
    try {
      const p = spawn(c.program, c.args, { detached: true, stdio: 'ignore', windowsHide: false, windowsVerbatimArguments: !!c.verbatim });
      p.once('error', () => resolve(false)); p.once('spawn', () => resolve(true)); p.unref();
    } catch { resolve(false); }
  });
}
