// The box around the program that lends a graphics card (see split.ts). The guard reads every message first (split-guard.ts). This is
// for what the guard cannot see: if somebody gets the program to do their bidding after all, it can do little on this PC.
//
//   - Linux, with bubblewrap: it sees the system (read only), the engines (read only), the graphics card and the one folder where it
//     keeps parts of models. Nothing else is there: no home folder, no data of Atlas, no other drives, no other programs.
//   - Windows: it runs at low integrity level (see confine.ts). It can change nothing but that one folder, and cannot read Atlas's
//     data, but it can read most of the owner's other files.
//   - It keeps the network of this PC in both, because it must be reached on 127.0.0.1.
//   - In a Flatpak it is in the box of the Flatpak already. Macs lend no cards.
//
// Where no box can be made, the card is lent without one, and the log says so: the guard is there on every PC. Where one can be made
// but does not work, the card is not lent: never quietly with full rights.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { canConfine, windowsLine, withoutHidden, type Careful, type How } from './confine.ts';
import type { Started } from './engines/supervisor.ts';
import { log } from './log.ts';

/** What a program for a graphics card needs to see of a Linux system. Only what is there is shown, and never more than read. */
const SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc', '/opt', '/sys', '/nix/store', '/gnu/store', '/run/opengl-driver', '/run/opengl-driver-32'];
const CARDS = /^(?:dri|kfd|dxg|nvidia.*)$/;

export function lendBoxArgs(p: Started & { look: string[]; change: string }, o: { exists?: (p: string) => boolean; devices?: string[] } = {}): string[] {
  const exists = o.exists ?? fs.existsSync, a: string[] = [];
  for (const d of SYSTEM) if (exists(d)) a.push('--ro-bind', d, d);
  a.push('--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp');
  for (const d of o.devices ?? fs.readdirSync('/dev')) if (CARDS.test(d)) a.push('--dev-bind', `/dev/${d}`, `/dev/${d}`);
  for (const d of p.look) if (exists(d)) a.push('--ro-bind', d, d);
  a.push('--bind', p.change, p.change, '--setenv', 'HOME', p.env.HOME ?? '/tmp');
  a.push('--unshare-user', '--unshare-pid', '--unshare-uts', '--die-with-parent', '--new-session', '--chdir', '/', '--', p.cmd, ...p.args);
  return a;
}

/** engines: the folders engines can be in, those that came with Atlas and those it fetched. change: where the program keeps parts of models. Undefined: no box can be made here. */
export function lendBox(careful: Careful, engines: string[], change: string, how: How | null = canConfine().can ? canConfine().how : null): ((p: Started) => Promise<Started>) | undefined {
  if (how === 'bubblewrap') return async p => {
    // The driver makes this one only when it is first needed, which takes rights that nobody has inside.
    if (p.env.CUDA_VISIBLE_DEVICES && !fs.existsSync('/dev/nvidia-uvm')) await new Promise<void>(ok => { execFile('nvidia-modprobe', ['-c0', '-u'], { timeout: 10_000 }, () => ok()); });
    // Everything is named by its real place, and the program is told the same, or it would look where nothing is.
    const real = (d: string) => { try { return fs.realpathSync(d); } catch { return d; } }, look = engines.map(real), env: Record<string, string> = withoutHidden(p.env);
    // The driver keeps what it prepared for the card in its home. Without a place for it, every loan would begin slowly.
    env.HOME = path.join(real(change), 'driver'); env.XDG_CACHE_HOME = env.HOME; fs.mkdirSync(env.HOME, { recursive: true });
    if (env.LD_LIBRARY_PATH) env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH.split(':').filter(Boolean).map(real).join(':');
    if (env.LLAMA_CACHE) env.LLAMA_CACHE = real(change) + path.sep;
    return { cmd: 'bwrap', args: lendBoxArgs({ cmd: real(p.cmd), args: p.args, env, look, change: real(change) }), env };
  };
  if (how === 'windows-low') return async p => {
    const cmd = await careful.lowProgram(engines.filter(d => fs.existsSync(d)), change), tmp = path.join(change, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
    return { cmd, args: [], env: { ...withoutHidden(p.env), TEMP: tmp, TMP: tmp, CUDA_CACHE_PATH: tmp, ATLAS_LOW_APP: p.cmd, ATLAS_LOW_LINE: windowsLine(p.cmd, p.args) } };
  };
  log('split', 'this PC cannot make a box for the program that lends its card', { why: canConfine().why ?? how });
  return undefined;
}
