// Asks an engine which graphics cards it can use. An engine that finds none says nothing and works on the
// processor, while Atlas would go on counting the card's memory. So Atlas asks, and when the answer is "none" it
// counts ordinary memory instead and says in plain words what is missing.
import { execFile } from '../programs.ts';
import fs from '../rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import type { Gpu, GpuReading } from '../gpu.ts';
import { engineEnv } from './supervisor.ts';

export type EngineDevice = { id: string; name: string; totalMb?: number; freeMb?: number };

/**
 * Reads the answer to "--list-devices". The text engine writes "  Vulkan0: name (16087 MiB, 15688 MiB free)", the
 * picture engine "Vulkan0<tab>name". The processor ("CPU") is not a card.
 */
export function parseDevices(out: string): EngineDevice[] {
  const found: EngineDevice[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z]+\d+)\s*(?::|\t)\s*(.+?)(?:\s+\((\d+) MiB, (\d+) MiB free\))?\s*$/.exec(line);
    if (m) found.push({ id: m[1], name: m[2], ...(m[3] ? { totalMb: Number(m[3]), freeMb: Number(m[4]) } : {}) });
  }
  return found;
}

/**
 * The cards this engine program can use. Null when it could not be asked: then nothing is known, and nothing changes.
 * more: extra settings for the engine, for example GGML_VK_VISIBLE_DEVICES to ask about one card.
 */
export function askDevices(exe: string, more: Record<string, string> = {}): Promise<EngineDevice[] | null> {
  return new Promise(resolve => {
    execFile(exe, ['--list-devices'], { env: engineEnv(exe, more), cwd: path.isAbsolute(exe) ? path.dirname(exe) : undefined, timeout: 20_000, windowsHide: true }, (err, stdout, stderr) => {
      const out = String(stdout) + '\n' + String(stderr), found = parseDevices(out);
      // "None" is believed only from an engine that ran to the end and gave its list.
      resolve(found.length ? found : !err && /^Available devices:|^CPU\t/m.test(out) ? [] : null);
    });
  });
}

/** What this computer has of the things an engine needs to reach a card through Vulkan. */
export type Look = {
  platform: string;
  cards: number;          // graphics cards Linux knows of
  library: boolean;       // the Vulkan library is installed
  drivers: number;        // Vulkan drivers for real cards
  nodes: number;          // doors to the cards in /dev/dri
  open: number;           // how many of them this account may use
  user: string;
};

const ls = (dir: string) => { try { return fs.readdirSync(dir); } catch { return []; } };
export function lookForVulkan(): Look {
  const user = (() => { try { return os.userInfo().username; } catch { return ''; } })();
  if (process.platform !== 'linux') return { platform: process.platform, cards: 0, library: true, drivers: 1, nodes: 0, open: 0, user };
  const libs = [...(process.env.LD_LIBRARY_PATH ?? '').split(':').filter(Boolean), '/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/usr/lib64', '/usr/lib', '/lib/x86_64-linux-gnu', '/lib64', '/usr/local/lib'];
  const home = process.env.HOME ?? '';
  // Where the Vulkan library looks for drivers. "lvp" is a driver that draws with the processor.
  const drivers = ['/usr/share/vulkan/icd.d', '/etc/vulkan/icd.d', '/usr/local/share/vulkan/icd.d', '/usr/local/etc/vulkan/icd.d', ...(home ? [path.join(home, '.local/share/vulkan/icd.d')] : [])]
    .flatMap(ls).filter(f => f.endsWith('.json') && !/^lvp_/.test(f));
  const nodes = ls('/dev/dri').filter(f => /^renderD\d+$/.test(f));
  const open = nodes.filter(f => { try { fs.accessSync('/dev/dri/' + f, fs.constants.R_OK | fs.constants.W_OK); return true; } catch { return false; } });
  // Cards that can run a model: AMD, Intel and NVIDIA. The small chip a server has for its screen is not one.
  const cards = ls('/sys/class/drm').filter(f => /^card\d+$/.test(f) && (() => { try { return /^0x(1002|8086|10de)$/i.test(fs.readFileSync(`/sys/class/drm/${f}/device/vendor`, 'utf8').trim()); } catch { return false; } })());
  return { platform: 'linux', cards: cards.length, library: libs.some(d => fs.existsSync(path.join(d, 'libvulkan.so.1'))), drivers: new Set(drivers).size, nodes: nodes.length, open: open.length, user };
}

const INSTALL = 'sudo apt install libvulkan1 mesa-vulkan-drivers';
/** What to install or change so the engines can use the card. The commands are for Ubuntu. */
export function vulkanAdvice(l: Look, nvidia = false): string {
  const name = /^[a-z_][a-z0-9_-]*$/.test(l.user) ? l.user : '$USER';
  const group = `sudo usermod -aG render,video ${name}`;
  if (l.platform === 'win32') return 'Install the newest driver for the card from its maker (AMD, Intel or NVIDIA). It brings Vulkan, which the engines need to reach the card. Then start Atlas again.';
  if (l.platform !== 'linux') return 'The engines found no graphics card they can use.';
  if (!l.library) return `Vulkan, which the engines need to reach the card, is not installed. On Ubuntu, run: ${INSTALL}`;
  if (!l.drivers) return nvidia ? `The Vulkan part of the NVIDIA driver is missing. Install NVIDIA's own driver again, and on Ubuntu run: ${INSTALL}` : `The Vulkan driver for the card is not installed. On Ubuntu, run: ${INSTALL}`;
  if (l.nodes && !l.open) return `The account Atlas runs as (${name === '$USER' ? 'yours' : name}) is not allowed to use the card. Run: ${group} and then sign out and in again, or restart the computer.`;
  if (!l.nodes) return 'Linux has not started a driver for the card: there is nothing in /dev/dri. Install the driver for the card. Inside a container or a virtual machine the card has to be passed in first.';
  return `Vulkan is installed, but it does not offer this card to the engines. Its driver may be missing or too old, or the card itself may be too old. On Ubuntu, run: ${INSTALL} and also: ${group} and then sign out and in again.`;
}

const SLOW = 'The graphics card cannot be used yet, so models run on the processor, which is much slower. ';

/**
 * Stands between Atlas and the measuring of the card. As long as the engines can use the card it changes nothing.
 * When they cannot, the numbers are those of ordinary memory, because that is what the models will take.
 * A computer whose text engine uses an NVIDIA card through CUDA is never changed here.
 */
export class CardWatch implements Gpu {
  private inner: Gpu; private tell: (what: string) => void;
  private ask: typeof askDevices; private look: () => Look;
  private asked = new Map<string, { at: number; found: EngineDevice[] | null }>();
  private none = new Set<string>();      // engine programs that found no card
  /** Set while the engines cannot use the card: why, and what to do. */
  why: string | null = null;

  constructor(inner: Gpu, tell: (what: string) => void, o: { ask?: typeof askDevices; look?: () => Look } = {}) {
    this.inner = inner; this.tell = tell; this.ask = o.ask ?? askDevices; this.look = o.look ?? lookForVulkan;
  }

  async measure(fresh?: boolean): Promise<GpuReading> {
    const r = await this.inner.measure(fresh);
    if (!this.why || r.kind === 'nvidia' || r.kind === 'apple' || r.kind === 'system') return r;
    const totalMb = Math.round(os.totalmem() / 1048576), freeMb = Math.round(os.freemem() / 1048576);
    return { kind: 'system', name: `${r.name}: cannot be used yet, using the processor`, totalMb, freeMb, usedMb: totalMb - freeMb, exact: false, at: r.at };
  }

  /** The cards an engine program found. Asked again after a minute when it found none: the owner may have installed what was missing. */
  async devices(exe: string): Promise<EngineDevice[] | null> {
    const had = this.asked.get(exe);
    if (had && (had.found?.length || Date.now() - had.at < 60_000)) return had.found;
    const found = await this.ask(exe).catch(() => null);
    this.asked.set(exe, { at: Date.now(), found });
    return found;
  }

  /** Called with the Vulkan engine that is about to be started. Never throws: the engine works on the processor by itself. */
  async check(engine: 'llama' | 'sd', exe: string): Promise<void> {
    try {
      const found = await this.devices(exe);
      if (found === null) return;
      if (found.length) {
        if (this.none.delete(exe) && !this.none.size && this.why) { this.why = null; this.tell('The graphics card can be used now.'); }
        return;
      }
      const r = await this.inner.measure().catch(() => null), l = this.look();
      // A computer without a graphics card: the processor is the plan, and there is nothing to say.
      if (!(r && r.kind !== 'system') && !l.cards) return;
      this.none.add(exe);
      const nvidia = r?.kind === 'nvidia', advice = vulkanAdvice(l, nvidia);
      // With an NVIDIA card the text engine has its own way to the card (CUDA), which is not looked at here: its numbers stay.
      if (!nvidia) this.why = SLOW + advice;
      this.tell((nvidia && engine === 'sd' ? 'Pictures and video cannot use the graphics card yet, so they are made on the processor, which is much slower. ' : SLOW) + advice);
    } catch { /* nothing is known: nothing changes */ }
  }
}
