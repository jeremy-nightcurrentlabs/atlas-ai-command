// Finds an Intel card on Linux. Its two drivers (i915 for older cards, xe for newer) do not say in files how much memory
// is in use: i915 tells the free amount only to administrators (i915_query.c, perfmon_capable), xe only through a call
// that a program like this one cannot make, and what each program holds (/proc/<pid>/fdinfo, drm-total-*) can be read
// for one's own programs only. So the files give the card, its name and its temperature, and the memory comes from the
// engine's own list (engines/devices.ts) and is never called exact.
import fs from './rooms/fs.ts';
import path from 'node:path';
import { FILES, hex, list, number, pciName, text, type AmdFiles } from './amd.ts';

const INTEL = '0x8086';
const LOOK_AGAIN_MS = 4000;    // asking for the temperature keeps a card awake

export type IntelCard = { dir: string; name: string | null; builtIn: boolean };

/** Both drivers give temperature and power only for cards of their own, never for graphics inside a processor (IS_DGFX in i915_hwmon.c and xe_hwmon.c). */
const sensors = (dir: string) => list(dir, 'hwmon').map(h => path.join(dir, 'hwmon', h)).find(h => ['i915', 'xe'].includes(text(h, 'name') ?? ''));
const driver = (dir: string) => { try { return path.basename(fs.readlinkSync(path.join(dir, 'driver'))); } catch { return null; } };
/** Where the card sits in the computer, like 0000:03:00.0. Graphics inside an Intel processor always sit at 00:02.0. */
const seat = (dir: string) => { try { return path.basename(fs.realpathSync(dir)); } catch { return ''; } };

/** The Intel card to use: one of its own before graphics built into the processor. */
export function findIntel(files: AmdFiles = FILES): IntelCard | null {
  const found: IntelCard[] = [];
  for (const c of list(files.drm).filter(n => /^card\d+$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))) {
    const dir = path.join(files.drm, c, 'device');
    if (text(dir, 'vendor')?.toLowerCase() !== INTEL || !['i915', 'xe'].includes(driver(dir) ?? '')) continue;
    // Linux's list has the name on the box only for some: "DG2 [Arc A770]" yes, "AlderLake-S GT1" no. The engine's list names the others.
    const id = hex(text(dir, 'device')), n = /^[0-9A-F]{4}$/.test(id) ? pciName('8086', id, files, true) : null;
    const name = n === null ? null : /^intel\b/i.test(n) ? n : `Intel ${n}`;
    found.push({ dir, name, builtIn: !sensors(dir) && /^[0-9a-f]{4}:00:02\.0$/i.test(seat(dir)) });
  }
  return found.sort((a, b) => Number(a.builtIn) - Number(b.builtIn))[0] ?? null;
}

let warm: { dir: string; c: number; at: number } | null = null;
/** How warm the card is, and whether it sleeps. A sleeping card is not woken for it. */
export function intelState(card: IntelCard): { tempC?: number; tempAt?: number; asleep?: boolean } {
  if (card.builtIn) return {};
  if (text(card.dir, 'power', 'runtime_status') === 'suspended') return { asleep: true };
  if (warm?.dir === card.dir && Date.now() - warm.at < LOOK_AGAIN_MS) return { tempC: warm.c, tempAt: warm.at };
  const s = sensors(card.dir);
  if (!s) return {};
  const pkg = [1, 2, 3, 4].find(i => text(s, `temp${i}_label`) === 'pkg') ?? 1;
  const c = number(s, `temp${pkg}_input`);
  if (c === null) return {};
  warm = { dir: card.dir, c: c / 1000, at: Date.now() };
  return { tempC: warm.c, tempAt: warm.at };
}
