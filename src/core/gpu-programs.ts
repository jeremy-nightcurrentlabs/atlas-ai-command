// Which other programs hold memory of the graphics card. Asked only when the owner presses the button for it, never by itself: on Windows
// it starts a program for a second or two. The names are shown on the screen and kept nowhere.
//   - Windows: its own counters, the ones the Task Manager shows, for a card of any maker.
//   - Linux: nvidia-smi for NVIDIA. For AMD and Intel what the driver tells about each open program, which are only those of the same user
//     (https://docs.kernel.org/gpu/drm-usage-stats.html).
import { execFile } from 'node:child_process';
import fs from './rooms/fs.ts';
import path from 'node:path';
import type { GpuReading } from './gpu.ts';
import { visible } from './tools/registry.ts';

export type Holder = { name: string; mb: number | null; count: number };
/** known: false when this PC does not say who holds the card. own: only programs of this user can be seen. */
export type Holders = { known: boolean; own?: boolean; programs: Holder[] };
type Seen = { pid: number; name: string; mb: number | null };
type Run = (cmd: string, args: string[]) => Promise<string>;

const MB = 1048576, LEAST = 1, MOST = 40;
const run: Run = (cmd, args) => new Promise((ok, no) => execFile(cmd, args, { timeout: 15_000, windowsHide: true, maxBuffer: 8 * MB }, (e, out) => (e ? no(e) : ok(String(out)))));
const POWERSHELL = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const ASK_WINDOWS = `[Console]::OutputEncoding=[Text.Encoding]::UTF8
Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Name -match '^luid_(0x[0-9A-Fa-f]+_0x[0-9A-Fa-f]+)') { "card\`t$($Matches[1])\`t$($_.DedicatedUsage)\`t$($_.SharedUsage)" }
}
Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -ErrorAction Stop | ForEach-Object {
  if ($_.Name -match '^pid_(\\d+)_luid_(0x[0-9A-Fa-f]+_0x[0-9A-Fa-f]+)') {
    $id = $Matches[1]; $card = $Matches[2]; $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    $name = if ($p.Description) { $p.Description } else { $p.ProcessName }
    "$id\`t$card\`t$($_.DedicatedUsage)\`t$($_.SharedUsage)\`t$name"
  }
}`;

/**
 * The lines Windows gives. Of several cards it is the one that by itself holds closest to what Atlas measured. What its programs hold together
 * tells less, because memory that programs share counts for each of them: 3.1 GB on a card that held 1.3. A card on which no program holds
 * anything is never the one.
 */
export function fromWindows(out: string, usedMb: number, builtIn: boolean): Seen[] {
  const cards = new Map<string, Seen[]>(), holds = new Map<string, number>();
  for (const l of out.split(/\r?\n/)) {
    const [pid, card, own, shared, ...name] = l.split('\t');
    if (pid === 'card' && card && /^\d+$/.test(own ?? '') && /^\d+$/.test(shared ?? '')) { holds.set(card, (holds.get(card) ?? 0) + (Number(own) + (builtIn ? Number(shared) : 0)) / MB); continue; }
    if (!/^\d+$/.test(pid) || !card || !/^\d+$/.test(own ?? '') || !/^\d+$/.test(shared ?? '')) continue;
    cards.set(card, [...cards.get(card) ?? [], { pid: Number(pid), name: name.join(' '), mb: (Number(own) + (builtIn ? Number(shared) : 0)) / MB }]);
  }
  const sum = (l: Seen[]) => l.reduce((n, p) => n + (p.mb ?? 0), 0), used = [...cards].filter(([, l]) => sum(l) >= LEAST), told = used.filter(([c]) => holds.has(c));
  const off = ([c, l]: [string, Seen[]]) => Math.abs((holds.get(c) ?? sum(l)) - usedMb);
  return (told.length ? told : used).sort((a, b) => off(a) - off(b))[0]?.[1] ?? [];
}
const PLAIN: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': '\'', '&amp;': '&' };
/** What `nvidia-smi -q -x` says about the first card, the one Atlas uses. */
export function fromNvidia(out: string): Seen[] {
  const card = /<gpu\b[\s\S]*?<\/gpu>/.exec(out)?.[0] ?? '', word = (s: string, k: string) => (new RegExp(`<${k}>([^<]*)</${k}>`).exec(s)?.[1] ?? '').replace(/&(?:lt|gt|quot|apos|amp);/g, x => PLAIN[x]).trim();
  return [...card.matchAll(/<process_info>[\s\S]*?<\/process_info>/g)].map(([p]) => ({ pid: Number(word(p, 'pid')), name: path.posix.basename(word(p, 'process_name').split(' ')[0]), mb: /^(\d+) MiB$/.test(word(p, 'used_memory')) ? Number.parseInt(word(p, 'used_memory'), 10) : null })).filter(p => p.pid > 0);
}
/** What the drivers of AMD and Intel say under /proc. A card that is open twice in one program counts once. */
export function fromDrivers(proc = '/proc'): Seen[] {
  const out: Seen[] = [], list = (d: string) => { try { return fs.readdirSync(d); } catch { return []; } };
  for (const pid of list(proc).filter(x => /^\d+$/.test(x))) {
    const at = path.join(proc, pid), seen = new Set<string>(); let kb = 0;
    for (const fd of list(path.join(at, 'fd'))) {
      try {
        if (!fs.readlinkSync(path.join(at, 'fd', fd)).startsWith('/dev/dri/')) continue;
        const t = fs.readFileSync(path.join(at, 'fdinfo', fd), 'utf8'), id = `${/^drm-pdev:\s*(\S+)/m.exec(t)?.[1]} ${/^drm-client-id:\s*(\d+)/m.exec(t)?.[1]}`;
        const m = /^drm-(?:resident|memory)-vram0?:\s*(\d+)(?: (KiB|MiB))?/m.exec(t); if (!m || seen.has(id)) continue;
        seen.add(id); kb += Number(m[1]) * (m[2] === 'MiB' ? 1024 : m[2] === 'KiB' ? 1 : 1 / 1024);
      } catch { /* it has ended, or belongs to somebody else */ }
    }
    if (kb > 0) { let name = ''; try { name = fs.readFileSync(path.join(at, 'comm'), 'utf8').trim(); } catch { /* it has ended */ } out.push({ pid: Number(pid), name, mb: kb / 1024 }); }
  }
  return out;
}
/** One line for each program, the biggest first. mine: the engines of Atlas, which the screen shows as its models. */
export function together(list: Seen[], mine: Set<number>): Holder[] {
  const by = new Map<string, Holder>();
  for (const p of list) {
    // The program that lends the card runs in a box, so Atlas knows the number of the box and not its own (split-box.ts).
    if (mine.has(p.pid) || (mine.size && /^(?:.*[\\/])?ggml-rpc-serve/.test(p.name)) || (p.mb !== null && p.mb < LEAST)) continue;
    const name = visible(p.name).trim().slice(0, 80), h = by.get(name) ?? { name, mb: null, count: 0 };
    h.count++; if (p.mb !== null) h.mb = (h.mb ?? 0) + p.mb; by.set(name, h);
  }
  return [...by.values()].map(h => ({ ...h, mb: h.mb === null ? null : Math.round(h.mb) })).sort((a, b) => (b.mb ?? 0) - (a.mb ?? 0)).slice(0, MOST);
}

export async function holders(g: GpuReading, mine: Set<number>, o: { platform?: string; run?: Run; proc?: string } = {}): Promise<Holders> {
  const on = o.platform ?? process.platform, ask = o.run ?? run;
  if (g.kind === 'system' || g.kind === 'apple') return { known: false, programs: [] };
  try {
    if (on === 'win32') return { known: true, programs: together(fromWindows(await ask(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', ASK_WINDOWS]), g.usedMb, !!g.builtIn), mine) };
    if (on !== 'linux') return { known: false, programs: [] };
    if (g.kind === 'nvidia') return { known: true, programs: together(fromNvidia(await ask('nvidia-smi', ['-q', '-x'])), mine) };
    return { known: true, own: true, programs: together(fromDrivers(o.proc), mine) };
  } catch { return { known: false, programs: [] }; }
}
