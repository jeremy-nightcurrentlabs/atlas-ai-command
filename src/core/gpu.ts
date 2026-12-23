// Measures graphics memory. The Governor never assumes: it asks here before every load.
import { execFile } from 'node:child_process';
import os from 'node:os';

export type GpuReading = {
  kind: 'nvidia' | 'apple' | 'system';   // "system" = no usable card found; numbers are system memory
  name: string;
  totalMb: number;
  freeMb: number;
  usedMb: number;
  exact: boolean;                          // false when the number is approximate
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
