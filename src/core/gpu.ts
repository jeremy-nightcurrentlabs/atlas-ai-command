// Measures graphics memory. The Governor never assumes: it asks here before every load.
import { execFile } from 'node:child_process';
import os from 'node:os';
import { findAmd, measureAmd, type AmdCard, type AmdFiles } from './amd.ts';

export type GpuReading = {
  kind: 'nvidia' | 'amd' | 'apple' | 'system';   // "system" = no usable card found; numbers are system memory
  name: string;
  totalMb: number;
  freeMb: number;
  usedMb: number;
  exact: boolean;                          // false when the number is approximate
  builtIn?: boolean;                       // true for graphics inside the processor, which use ordinary memory
  asleep?: boolean;                        // the card has nothing to do and saves power: it has no temperature to tell
  tempC?: number;                          // how warm the card is, where it says so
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

export class SystemGpu implements Gpu {
  private last: GpuReading | null = null;
  private nvidia: boolean | null = null;
  private amd: AmdCard | null = null;
  private files: AmdFiles | undefined;

  /** files: where Linux tells about AMD cards. Only tests give another place. */
  constructor(files?: AmdFiles) { this.files = files; }

  async measure(fresh = false): Promise<GpuReading> {
    if (!fresh && this.last && Date.now() - this.last.at < 400) return this.last;
    this.last = await this.read();
    return this.last;
  }

  private async read(): Promise<GpuReading> {
    if (process.env.ATLAS_NO_GPU !== '1' && this.nvidia !== false) {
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
    if (process.env.ATLAS_NO_GPU !== '1' && (process.platform === 'linux' || this.files)) {
      // Looked for until it is found: right after the computer starts, the driver may not be ready yet.
      this.amd ??= findAmd(this.files);
      if (this.amd) return measureAmd(this.amd, Math.round(os.freemem() / 1048576));
    }
    const totalMb = Math.round(os.totalmem() / 1048576);
    const freeMb = Math.round(os.freemem() / 1048576);
    const apple = process.platform === 'darwin' && process.arch === 'arm64';
    return {
      kind: apple ? 'apple' : 'system',
      name: apple ? 'Apple chip (memory shared with the system)' : 'No graphics card found: using the processor',
      totalMb, freeMb, usedMb: totalMb - freeMb, exact: false, at: Date.now(),
    };
  }
}
