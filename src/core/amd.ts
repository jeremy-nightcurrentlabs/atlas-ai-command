// Measures an AMD card on Linux. The system's own driver (amdgpu) says everything in small files that every program
// may read, so nothing has to be installed: https://docs.kernel.org/gpu/amdgpu/driver-misc.html
import fs from './rooms/fs.ts';
import path from 'node:path';
import type { GpuReading } from './gpu.ts';

const MB = 1048576;
const AMD = '0x1002';
const LOOK_AGAIN_MS = 7000;    // how often the warmth of a card that does nothing is asked for: see warmth()
const IN_USE_MB = 400;           // more than a card holds by itself

/** before: what the card held when it was last known for sure, in bytes, from the moment it falls asleep until that is back in place. */
export type AmdCard = { dir: string; name: string; builtIn: boolean; totalMb: number; held?: number; before?: number };
export type AmdFiles = { drm: string; cardNames: string[]; pciNames: string[] };
export const FILES: AmdFiles = {
  drm: '/sys/class/drm',
  cardNames: ['/usr/share/libdrm/amdgpu.ids', '/opt/amdgpu/share/libdrm/amdgpu.ids'],
  pciNames: ['/usr/share/misc/pci.ids', '/usr/share/hwdata/pci.ids'],
};

export const text = (...p: string[]): string | null => { try { return fs.readFileSync(path.join(...p), 'utf8').trim(); } catch { return null; } };
export const list = (...p: string[]): string[] => { try { return fs.readdirSync(path.join(...p)); } catch { return []; } };
export const number = (...p: string[]): number | null => { const t = text(...p); return t !== null && /^\d+$/.test(t) ? Number(t) : null; };
export const hex = (s: string | null) => (s ?? '').replace(/^0x/i, '').toUpperCase();

const sensors = (dir: string) => list(dir, 'hwmon').map(h => path.join(dir, 'hwmon', h)).find(h => text(h, 'name') === 'amdgpu');

/** Graphics that are part of the processor use ordinary memory. Only those have this one voltage sensor, and their own shape of report. */
function isBuiltIn(dir: string): boolean {
  const s = sensors(dir);
  if (s && fs.existsSync(path.join(s, 'in1_input'))) return true;
  try { return [2, 3].includes(fs.readFileSync(path.join(dir, 'gpu_metrics'))[2]); } catch { return false; }
}

/** The name on the box, from the lists that come with the graphics drivers and with Linux itself. */
function nameOf(dir: string, files: AmdFiles): string | null {
  const id = hex(text(dir, 'device')), rev = hex(text(dir, 'revision')).padStart(2, '0');
  if (!/^[0-9A-F]{4}$/.test(id)) return null;
  const own = (n: string) => (/^(AMD|ATI)\b/i.test(n) ? n : `AMD ${n}`);
  for (const f of files.cardNames) {
    for (const l of (text(f) ?? '').split('\n')) { const p = l.split(',').map(s => s.trim()); if (p.length >= 3 && p[0].toUpperCase() === id && p[1].toUpperCase() === rev) return own(p.slice(2).join(', ')); }
  }
  const n = pciName('1002', id, files);
  return n === null ? null : own(n);
}

/** The name Linux's own list has for a card of any maker. What stands in square brackets there is the name on the box; boxOnly leaves out names without one. */
export function pciName(maker: string, id: string, files: AmdFiles, boxOnly = false): string | null {
  for (const f of files.pciNames) {
    let theirs = false;
    for (const l of (text(f) ?? '').split('\n')) {
      if (/^[0-9a-f]{4} /i.test(l)) theirs = l.slice(0, 4).toLowerCase() === maker.toLowerCase();
      else if (theirs && l.slice(0, 7).toUpperCase() === `\t${id.toUpperCase()}  `) { const n = l.slice(7).trim(); return /\[(.+)\]/.exec(n)?.[1] ?? (boxOnly ? null : n); }
    }
  }
  return null;
}

/** The AMD card to use: one of its own before graphics built into the processor, and of several the one with the most memory. */
export function findAmd(files: AmdFiles = FILES): AmdCard | null {
  const found: AmdCard[] = [];
  for (const c of list(files.drm).filter(n => /^card\d+$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))) {
    // The real place of the card in the computer. Its number (card0, card1) can change when the driver starts again.
    let dir = path.join(files.drm, c, 'device');
    try { dir = fs.realpathSync(dir); } catch { continue; }
    if (text(dir, 'vendor')?.toLowerCase() !== AMD) continue;
    const total = number(dir, 'mem_info_vram_total');
    if (!total || number(dir, 'mem_info_vram_used') === null) continue;      // an older driver that does not say
    const builtIn = isBuiltIn(dir);
    found.push({ dir, builtIn, totalMb: Math.round(total / MB), name: nameOf(dir, files) ?? (builtIn ? 'AMD graphics' : 'AMD graphics card') });
  }
  return found.sort((a, b) => Number(a.builtIn) - Number(b.builtIn) || b.totalMb - a.totalMb)[0] ?? null;
}

let warm: { dir: string; c: number; at: number } | null = null;
/**
 * How warm the card is. Asking keeps a card awake, and one that has nothing to do goes to sleep after five seconds to
 * save power. So a card that holds nothing is asked only now and then.
 */
function warmth(dir: string, inUse: boolean): { tempC?: number; tempAt?: number } {
  if (!inUse && warm?.dir === dir && Date.now() - warm.at < LOOK_AGAIN_MS) return { tempC: warm.c, tempAt: warm.at };
  const s = sensors(dir);
  if (!s) return {};
  const edge = [1, 2, 3].find(i => text(s, `temp${i}_label`) === 'edge') ?? 1;
  const c = number(s, `temp${edge}_input`);
  if (c === null) return {};
  warm = { dir, c: c / 1000, at: Date.now() };
  return { tempC: warm.c, tempAt: warm.at };
}

/** One measurement. Throws when the card does not answer: the caller never puts a guess in its place. */
export function measureAmd(card: AmdCard, ramFreeMb: number): GpuReading {
  const own = number(card.dir, 'mem_info_vram_total'), used = number(card.dir, 'mem_info_vram_used');
  if (!own || used === null) throw new Error('The graphics card could not be measured just now');
  const lent = number(card.dir, 'mem_info_gtt_total') ?? 0, lentUsed = number(card.dir, 'mem_info_gtt_used') ?? 0;
  const asleep = !card.builtIn && /^(suspended|suspending|resuming)$/.test(text(card.dir, 'power', 'runtime_status') ?? '');
  const at = Date.now();
  if (card.builtIn) {
    // It has a small part of ordinary memory for itself and borrows more when needed. What it can really get depends on
    // what other programs leave, so these numbers are never called exact.
    const total = own + lent, free = Math.max(0, own - used) + Math.min(Math.max(0, lent - lentUsed), ramFreeMb * MB);
    const totalMb = Math.round(total / MB), freeMb = Math.min(totalMb, Math.round(free / MB));
    return { kind: 'amd', name: `${card.name} (built in, memory shared with the system)`, builtIn: true, totalMb, freeMb, usedMb: totalMb - freeMb, exact: false, at, ...warmth(card.dir, used + lentUsed > IN_USE_MB * MB) };
  }
  // Before the card sleeps, the driver moves what it holds to ordinary memory. After waking, each piece returns only when
  // it is used again. A model that waits there still needs its place on the card, so until it is back (or gone from both
  // places) it is counted as if it had never left.
  const both = Math.min(own, used + lentUsed);
  if (asleep) card.before ??= card.held ?? both;
  else if (card.before !== undefined) { card.before = Math.min(card.before, both); if (used >= card.before * 0.95) card.before = undefined; }
  const held = asleep ? Math.max(card.before!, Math.min(both, card.held ?? both)) : Math.max(used, card.before ?? 0);
  if (!asleep) card.held = held;
  const totalMb = Math.round(own / MB), usedMb = Math.round(held / MB);
  return { kind: 'amd', name: card.name, totalMb, usedMb, freeMb: totalMb - usedMb, exact: true, at, ...(asleep ? { asleep: true } : warmth(card.dir, held > IN_USE_MB * MB)) };
}
