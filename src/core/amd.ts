// Measures an AMD card on Linux. The system's own driver (amdgpu) says everything in small files that every program
// may read, so nothing has to be installed: https://docs.kernel.org/gpu/amdgpu/driver-misc.html
import fs from 'node:fs';
import path from 'node:path';
import type { GpuReading } from './gpu.ts';

const MB = 1048576;
const AMD = '0x1002';
const LOOK_AGAIN_MS = 10_000;    // how often the warmth of a card that does nothing is asked for: see warmth()
const IN_USE_MB = 400;           // more than a card holds by itself

export type AmdCard = { dir: string; name: string; builtIn: boolean; totalMb: number };
export type AmdFiles = { drm: string; cardNames: string[]; pciNames: string[] };
export const FILES: AmdFiles = {
  drm: '/sys/class/drm',
  cardNames: ['/usr/share/libdrm/amdgpu.ids', '/opt/amdgpu/share/libdrm/amdgpu.ids'],
  pciNames: ['/usr/share/misc/pci.ids', '/usr/share/hwdata/pci.ids'],
};

const text = (...p: string[]): string | null => { try { return fs.readFileSync(path.join(...p), 'utf8').trim(); } catch { return null; } };
const list = (...p: string[]): string[] => { try { return fs.readdirSync(path.join(...p)); } catch { return []; } };
const number = (...p: string[]): number | null => { const t = text(...p); return t !== null && /^\d+$/.test(t) ? Number(t) : null; };
const hex = (s: string | null) => (s ?? '').replace(/^0x/i, '').toUpperCase();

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
  for (const f of files.pciNames) {
    let amd = false;
    for (const l of (text(f) ?? '').split('\n')) {
      if (/^[0-9a-f]{4} /i.test(l)) amd = /^1002 /.test(l);
      else if (amd && l.slice(0, 7).toUpperCase() === `\t${id}  `) { const n = l.slice(7).trim(); return own(/\[(.+)\]/.exec(n)?.[1] ?? n); }
    }
  }
  return null;
}

/** The AMD card to use: one of its own before graphics built into the processor, and of several the one with the most memory. */
export function findAmd(files: AmdFiles = FILES): AmdCard | null {
  const found: AmdCard[] = [];
  for (const c of list(files.drm).filter(n => /^card\d+$/.test(n)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))) {
    const dir = path.join(files.drm, c, 'device');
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
function warmth(dir: string, inUse: boolean): number | null {
  if (!inUse && warm?.dir === dir && Date.now() - warm.at < LOOK_AGAIN_MS) return warm.c;
  const s = sensors(dir);
  if (!s) return null;
  const edge = [1, 2, 3].find(i => text(s, `temp${i}_label`) === 'edge') ?? 1;
  const c = number(s, `temp${edge}_input`);
  if (c === null) return null;
  warm = { dir, c: c / 1000, at: Date.now() };
  return warm.c;
}

/** One measurement. Throws when the card does not answer: the caller never puts a guess in its place. */
export function measureAmd(card: AmdCard, ramFreeMb: number): GpuReading {
  const own = number(card.dir, 'mem_info_vram_total'), used = number(card.dir, 'mem_info_vram_used');
  if (!own || used === null) throw new Error('The graphics card could not be measured just now');
  const lent = number(card.dir, 'mem_info_gtt_total') ?? 0, lentUsed = number(card.dir, 'mem_info_gtt_used') ?? 0;
  const asleep = !card.builtIn && text(card.dir, 'power', 'runtime_status') === 'suspended';
  const at = Date.now();
  if (card.builtIn) {
    // It has a small part of ordinary memory for itself and borrows more when needed. What it can really get depends on
    // what other programs leave, so these numbers are never called exact.
    const total = own + lent, free = Math.max(0, own - used) + Math.min(Math.max(0, lent - lentUsed), ramFreeMb * MB);
    const totalMb = Math.round(total / MB), freeMb = Math.min(totalMb, Math.round(free / MB)), c = warmth(card.dir, used + lentUsed > IN_USE_MB * MB);
    return { kind: 'amd', name: `${card.name} (built in, memory shared with the system)`, builtIn: true, totalMb, freeMb, usedMb: totalMb - freeMb, exact: false, at, ...(c === null ? {} : { tempC: c }) };
  }
  // Before the card sleeps, the driver moves what it holds to ordinary memory, and back when it wakes. A model that
  // waits there still needs its place on the card.
  const held = Math.min(own, asleep ? used + lentUsed : used);
  const totalMb = Math.round(own / MB), usedMb = Math.round(held / MB), c = asleep ? null : warmth(card.dir, held > IN_USE_MB * MB);
  return { kind: 'amd', name: card.name, totalMb, usedMb, freeMb: totalMb - usedMb, exact: true, at, ...(asleep ? { asleep: true } : {}), ...(c === null ? {} : { tempC: c }) };
}
