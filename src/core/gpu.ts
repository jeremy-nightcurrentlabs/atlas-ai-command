// Measures graphics memory. The Governor never assumes: it asks here before every load.
import { execFile } from 'node:child_process';
import os from 'node:os';
import { findAmd, measureAmd, type AmdCard, type AmdFiles } from './amd.ts';
import { closeWindows, findWindowsCard, measureWindows, type WinCard } from './gpu-windows.ts';
import { findIntel, intelState, type IntelCard } from './intel.ts';
import { engineDevices, makerOf, matchCard, namedBuiltIn, tidy, type EngineDevice, type EngineDevices } from './engines/devices.ts';
export { namedBuiltIn };

/** What the desktop and small programs take of a card on an ordinary day. What suits a computer goes by this, and never by what happens to be free just now. */
export const idleUseMb = (totalMb: number): number => Math.max(1024, Math.round(totalMb * 0.1));

export type GpuReading = {
  kind: 'nvidia' | 'amd' | 'intel' | 'other' | 'apple' | 'system';   // "system" = no usable card found; numbers are system memory. "other" = a card of another maker that the engine can use
  name: string;
  card?: string;                           // what the engine calls this card in its own list, when the numbers come from there
  totalMb: number;
  freeMb: number;
  usedMb: number;
  exact: boolean;                          // false when the number is approximate
  builtIn?: boolean;                       // true for graphics inside the processor, which use ordinary memory
  asleep?: boolean;                        // the card has nothing to do and saves power: it has no temperature to tell
  tempC?: number;                          // how warm the card is, where it says so
  tempAt?: number;                         // when that was read, if earlier than the rest
  at: number;
};

export interface Gpu {
  measure(fresh?: boolean): Promise<GpuReading>;
}

function run(cmd: string, args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => err ? reject(err) : resolve(String(stdout)));
  });
}

const SHARED = ' (built in, memory shared with the system)';
const LOOK_FOR_OTHERS_MS = 3_600_000;
const ASK_NVIDIA_AGAIN_MS = 60_000;
const FIND_AGAIN_MS = 60_000;

export class SystemGpu implements Gpu {
  private last: GpuReading | null = null;
  private nvidia: boolean | null = null;
  private askedNvidia = 0;
  private amd: AmdCard | null = null;
  private windows: WinCard | null = null;
  private lookedWindows = 0;
  private intel: IntelCard | null = null;
  private files: AmdFiles | undefined;
  private devices: EngineDevices | null;

  /**
   * files: where Linux tells about cards. Only tests give another place.
   * devices: the engine's own list of cards. Tests that give files get none unless they bring one.
   */
  constructor(files?: AmdFiles, devices?: EngineDevices | null) { this.files = files; this.devices = devices === undefined ? (files ? null : engineDevices) : devices; }

  /** Ends the small program that measures cards on Windows. */
  close() { closeWindows(); }

  async measure(fresh = false): Promise<GpuReading> {
    if (!fresh && this.last && Date.now() - this.last.at < 400) return this.last;
    this.last = await this.read();
    return this.last;
  }

  /** A card as the engine's list has it. Never exact: see engines/devices.ts for what "free" means there. */
  private listed(d: EngineDevice, ramFreeMb: number, known: { kind?: GpuReading['kind']; name?: string | null; builtIn?: boolean } = {}): GpuReading {
    const maker = makerOf(d.name), builtIn = known.builtIn ?? namedBuiltIn(d.name);
    // An NVIDIA card that nvidia-smi does not answer for has no NVIDIA driver the CUDA engine could use: it counts as "other".
    const kind = known.kind ?? (maker === 'amd' || maker === 'intel' ? maker : 'other');
    const freeMb = builtIn ? Math.min(d.freeMb, ramFreeMb) : d.freeMb;
    return { kind, name: (known.name ?? tidy(d.name)) + (builtIn ? SHARED : ''), card: d.name, totalMb: d.totalMb, freeMb, usedMb: d.totalMb - freeMb, exact: false, at: Date.now(), ...(builtIn ? { builtIn: true } : {}) };
  }

  private async read(): Promise<GpuReading> {
    const off = process.env.ATLAS_NO_GPU === '1';
    // While only graphics inside the processor are known, the driver of a real card may just have been late.
    if (this.nvidia === false && this.last?.builtIn && Date.now() - this.askedNvidia > ASK_NVIDIA_AGAIN_MS) this.nvidia = null;
    if (!off && this.nvidia !== false) {
      this.askedNvidia = Date.now();
      try {
        const out = await run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,memory.used,temperature.gpu', '--format=csv,noheader,nounits']);
        const first = out.trim().split(/\r?\n/)[0];
        const [name, total, free, used, temp] = first.split(',').map(s => s.trim());
        if (Number(total) > 0) {
          this.nvidia = true;
          return { kind: 'nvidia', name, totalMb: Number(total), freeMb: Number(free), usedMb: Number(used), exact: true, at: Date.now(), ...(temp && Number.isFinite(Number(temp)) ? { tempC: Number(temp) } : {}) };
        }
      } catch (e) {
        // Once the card has been measured, a failed reading must never be replaced by a guess:
        // the Governor would think everything fits.
        if (this.nvidia === true) throw new Error('The graphics card could not be measured just now');
      }
      this.nvidia = false;
    }
    const totalMb = Math.round(os.totalmem() / 1048576);
    const freeMb = Math.round(os.freemem() / 1048576);
    let waiting = '';
    if (!off && (process.platform === 'linux' || this.files)) {
      // Looked for until it is found: right after the computer starts, the driver may not be ready yet.
      if (!this.amd || this.amd.builtIn) this.amd = findAmd(this.files) ?? this.amd;
      if (this.amd && !this.amd.builtIn) return measureAmd(this.amd, freeMb);
      if (!this.intel || this.intel.builtIn) this.intel = findIntel(this.files) ?? this.intel;
      const intel = this.intel;
      if (intel && !intel.builtIn) {
        const list = await this.devices?.list() ?? null;
        const d = list && matchCard({ kind: 'intel', name: intel.name ?? '', totalMb: 0 }, list.filter(x => intel.name || !namedBuiltIn(x.name)));
        if (d) return { ...this.listed(d, freeMb, { kind: 'intel', name: intel.name, builtIn: false }), ...intelState(intel) };
        // A card that is there but whose memory nobody can tell: without the engine not yet, and without a driver for Vulkan never.
        waiting = `${intel.name ?? 'Intel graphics card'}: ${list ? 'the engine cannot use this card, its Vulkan driver may be missing' : 'its memory is measured once a model has been started'}`;
      }
      if (this.amd || intel?.builtIn) {
        // Only graphics inside the processor are known so far. A card of another maker beside them comes first.
        const list = await this.devices?.list(LOOK_FOR_OTHERS_MS) ?? null;
        const other = list?.filter(x => !namedBuiltIn(x.name) && !(this.amd && makerOf(x.name) === 'amd') && !(intel && makerOf(x.name) === 'intel')).sort((a, b) => b.totalMb - a.totalMb)[0];
        if (other && !waiting) return this.listed((await this.devices!.list())?.find(x => x.name === other.name && x.totalMb === other.totalMb) ?? other, freeMb, { builtIn: false });
        if (this.amd) return measureAmd(this.amd, freeMb);
        const d = list && matchCard({ kind: 'intel', name: intel!.name ?? '', totalMb: 0, builtIn: true }, list);
        if (d) return this.listed(d, freeMb, { kind: 'intel', name: intel!.name, builtIn: true });
        // It works in ordinary memory, so until the engine can say more, that is what there is to tell.
        return { kind: 'intel', name: (intel!.name ?? 'Intel graphics') + SHARED, builtIn: true, totalMb, freeMb, usedMb: totalMb - freeMb, exact: false, at: Date.now() };
      }
    }
    if (!off && process.platform === 'win32' && !this.files) {
      if ((!this.windows || this.windows.builtIn) && Date.now() - this.lookedWindows > FIND_AGAIN_MS) { this.windows = await findWindowsCard().catch(() => null) ?? this.windows; this.lookedWindows = Date.now(); }
      if (this.windows) return measureWindows(this.windows);
    }
    if (!off && !waiting && process.platform !== 'darwin' && this.devices) {
      // Any other card the engine can work on: other makers on Linux, and every card but NVIDIA's on Windows.
      const list = await this.devices.list();
      const d = list?.slice().sort((a, b) => Number(namedBuiltIn(a.name)) - Number(namedBuiltIn(b.name)) || b.totalMb - a.totalMb)[0];
      if (d) return this.listed(d, freeMb);
    }
    const apple = process.platform === 'darwin' && process.arch === 'arm64';
    return {
      kind: apple ? 'apple' : 'system',
      name: apple ? 'Apple chip (memory shared with the system)' : waiting || 'No graphics card found: using the processor',
      totalMb, freeMb, usedMb: totalMb - freeMb, exact: false, at: Date.now(),
    };
  }
}
