// The box around the program that lends a graphics card (see split.ts). The guard reads every message first (split-guard.ts). This is
// for what the guard cannot see: if somebody gets the program to do their bidding after all, it can do little on this PC.
//
//   - Linux, with bubblewrap: it sees the system (read only), the engines (read only), the graphics card and the one folder where it
//     keeps parts of models. Nothing else is there: no home folder, no data of Atlas, no other drives, no other programs.
//   - Windows: it runs at low integrity level (see confine.ts), as an outsider to every workspace. It can change that one folder and the
//     few places that Windows leaves open to such programs. It cannot read Atlas's data, but it can read most of the owner's other files.
//   - It keeps the network of this PC in both, because it must be reached on 127.0.0.1.
//   - Macs lend no cards. In a Flatpak, and on a Linux PC without a working bubblewrap, there is no box.
//
// Where no box can be made, the card is lent without one, and the screen says so: the guard is there on every PC. Where one can be made
// but does not work, the card is not lent: never quietly with full rights.
import { execFile } from './programs.ts';
import fs from './rooms/fs.ts';
import path from 'node:path';
import { canConfine, windowsLine, withoutHidden, type Careful, type How } from './confine.ts';
import type { Started } from './engines/supervisor.ts';

/** What a program for a graphics card needs to see of a Linux system. Only what is there is shown, and never more than read. */
const SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc', '/opt', '/sys', '/nix/store', '/gnu/store', '/run/current-system', '/run/opengl-driver', '/run/opengl-driver-32'];
const CARDS = /^(?:dri|kfd|dxg|nvidia.*)$/;

const myHow = (): How | null => { const c = canConfine(); return c.can && (c.how === 'bubblewrap' || c.how === 'windows-low') ? c.how : null; };
export const canBox = () => myHow() !== null;

/** hide: Atlas's own data, for when it lies in a place of the system. */
export function lendBoxArgs(p: Started & { look: string[]; change: string; hide: string }, o: { exists?: (p: string) => boolean; devices?: string[] } = {}): string[] {
  const exists = o.exists ?? fs.existsSync, a: string[] = [];
  for (const d of SYSTEM) if (exists(d)) a.push('--ro-bind', d, d);
  a.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', p.hide);
  for (const d of o.devices ?? fs.readdirSync('/dev')) if (CARDS.test(d)) a.push('--dev-bind', `/dev/${d}`, `/dev/${d}`);
  for (const d of new Set([...p.look, path.posix.dirname(p.cmd)])) if (exists(d)) a.push('--ro-bind', d, d);
  a.push('--bind', p.change, p.change, '--setenv', 'HOME', p.env.HOME ?? '/tmp');
  a.push('--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--die-with-parent', '--new-session', '--chdir', '/', '--', p.cmd, ...p.args);
  return a;
}

/** A folder in the place that the program can change. Something else with that name, which it may have left there, goes. */
function ownFolder(dir: string): string {
  try { if (!fs.lstatSync(dir).isDirectory()) fs.rmSync(dir, { force: true }); } catch { /* nothing there */ }
  fs.mkdirSync(dir, { recursive: true }); return dir;
}

/** engines: the folders engines can be in, those that came with Atlas and those it fetched. change: where the program keeps parts of models. data: Atlas's own. Undefined: no box can be made here. Throws when it should work and does not. */
export async function lendBox(careful: Careful, engines: string[], change: string, data: string, how: How | null = myHow()): Promise<((p: Started) => Promise<Started>) | undefined> {
  if (how === 'bubblewrap') return async p => {
    // The driver makes this one only when it is first needed, which takes rights that nobody has inside.
    if (p.env.CUDA_VISIBLE_DEVICES && !fs.existsSync('/dev/nvidia-uvm')) await new Promise<void>(ok => { execFile('nvidia-modprobe', ['-c0', '-u'], { timeout: 10_000 }, () => ok()); });
    // Everything is named by its real place, and the program is told the same, or it would look where nothing is.
    const real = (d: string) => { try { return fs.realpathSync(d); } catch { return d; } }, look = engines.map(real), env: Record<string, string> = withoutHidden(p.env);
    // The driver keeps what it prepared for the card in its home. Without a place for it, every loan would begin slowly.
    env.HOME = env.XDG_CACHE_HOME = ownFolder(path.join(real(change), 'driver'));
    if (env.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH.split(':').filter(Boolean).map(real).join(':');
    if (env.LLAMA_CACHE) env.LLAMA_CACHE = real(change) + path.sep;
    return { cmd: 'bwrap', args: lendBoxArgs({ cmd: real(p.cmd), args: p.args, env, look, change: real(change), hide: real(data) }), env };
  };
  if (how === 'windows-low') {
    // Marking the folders can take a while, so it is done before the loan begins to wait for the program.
    const low = await careful.lowProgram(engines.filter(d => fs.existsSync(d)), change);
    return async p => {
      const tmp = ownFolder(path.join(change, 'tmp'));
      return { cmd: low.launcher, args: [], env: { ...withoutHidden(p.env), TEMP: tmp, TMP: tmp, CUDA_CACHE_PATH: tmp, ATLAS_LOW_APP: p.cmd, ATLAS_LOW_LINE: windowsLine(p.cmd, p.args), ATLAS_LOW_OUTSIDE: low.outside } };
    };
  }
  return undefined;
}
