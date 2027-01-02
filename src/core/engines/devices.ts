// Asks the engine itself which graphics cards it can use, and makes it use the one Atlas measures.
//
// `llama-server --list-devices` of the Vulkan build prints one line for each card, with its memory. Facts from the
// engine's source (llama.cpp b13528, ggml-vulkan.cpp and common/arg.cpp) and the Vulkan text on VK_EXT_memory_budget:
// - "free" is the driver's budget for the asking program minus what that program holds. The Vulkan text calls the budget
//   a guideline that may change with other activity. Whether it leaves out what other programs hold is up to each
//   driver, and a driver without this report gives free = total. So these numbers are never called exact.
// - Without GGML_VK_VISIBLE_DEVICES the list holds every real card the engine can work on, built-in graphics included.
//   The text engine then spreads a model over all cards that are not built in, and the picture engine takes the first.
// - GGML_VK_VISIBLE_DEVICES=N leaves only the card at place N of Vulkan's own list, which also counts software stand-ins
//   and the same card under a second driver. Both engines read it, and with one card left nothing can be spread.
import { execFile } from '../programs.ts';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import { bundledEnginesDir, engineFolder, findFile } from './fetch.ts';
import { findBuild } from './manifest.ts';
import { defaultDataDir } from '../paths.ts';
import type { GpuReading } from '../gpu.ts';

export type EngineDevice = { id: string; name: string; totalMb: number; freeMb: number };
/** exe, arguments, extra environment, time limit: the text the program printed. */
export type Run = (exe: string, args: string[], env: Record<string, string>, timeoutMs: number) => Promise<string>;

const VISIBLE = 'GGML_VK_VISIBLE_DEVICES';
const RUN_LIMIT_MS = 8000;
const EVERY_MS = 30_000;          // starting the engine wakes a sleeping card, so it is not done at every measurement
const EMPTY_EVERY_MS = 300_000;   // a machine without a card rarely gets one while it runs, and an engine that did not answer rarely does a moment later
const KEEP_MS = 300_000;          // how long an old list is used while a new one cannot be had
const MOST_CARDS = 16;

/** Drawing done by the processor under the name of a card (llvmpipe, lavapipe, SwiftShader, Windows' own). Never a card. */
export const isSoftware = (name: string) => /llvmpipe|lavapipe|softpipe|swiftshader|swrast|software rasteri[sz]er|basic render/i.test(name);

/** What the engine printed, as cards. Lines that are not about a card are left out, and so are software stand-ins unless all are asked for. */
export function parseDevices(out: string, all = false): EngineDevice[] {
  const found: EngineDevice[] = [];
  for (const l of out.split(/\r?\n/)) {
    const m = /^\s+([A-Za-z]+\d+): (.+) \((\d+) MiB, (\d+) MiB free\)\s*$/.exec(l);
    if (!m || (!all && isSoftware(m[2]))) continue;
    const totalMb = Number(m[3]);
    if (totalMb > 0) found.push({ id: m[1], name: m[2].trim(), totalMb, freeMb: Math.min(totalMb, Number(m[4])) });
  }
  return found;
}

const runProgram: Run = (exe, args, env, timeoutMs) => new Promise((resolve, reject) => {
  execFile(exe, args, { timeout: timeoutMs, killSignal: 'SIGKILL', windowsHide: true, cwd: path.dirname(exe), env: { ...process.env, ...env }, maxBuffer: 1 << 20 },
    (err, stdout) => err ? reject(err) : resolve(String(stdout)));
});

/** The text engine built for Vulkan, if it is on this computer: shipped with Atlas or downloaded earlier. Nothing is downloaded here. */
export function listingEngine(folders: string[] = [bundledEnginesDir(), path.join(defaultDataDir(), 'engines')]): string | null {
  const build = findBuild('llama', 'vulkan');
  if (!build) return null;
  for (const f of folders) {
    try {
      const dir = path.join(f, engineFolder(build));
      if (!fs.existsSync(path.join(dir, '.installed'))) continue;
      const exe = findFile(dir, build.exe);
      if (exe) return exe;
    } catch { /* a folder that cannot be read has no engine for us */ }
  }
  return null;
}

export class EngineDevices {
  private exe: () => string | null;
  private run: Run;
  private everyMs: number;
  private found: { list: EngineDevice[]; at: number } | null = null;
  private tried = 0;
  private failed = false;           // the engine was started and gave no answer: it is not asked again soon, each try can take the whole time limit
  private asking: Promise<void> | null = null;
  private places: { of: string; byCard: (number | null)[] } | null = null;
  /** How often the engine was started. For tests. */
  runs = 0;

  constructor(o: { exe?: () => string | null; run?: Run; everyMs?: number } = {}) {
    this.exe = o.exe ?? (() => listingEngine());
    this.run = o.run ?? runProgram;
    this.everyMs = o.everyMs ?? EVERY_MS;
  }

  private async ask(env: Record<string, string> = {}, all = false): Promise<EngineDevice[]> {
    const exe = this.exe();
    if (!exe) throw new Error('no engine');
    this.runs++;
    return parseDevices(await this.run(exe, ['--list-devices'], env, RUN_LIMIT_MS), all);
  }

  /**
   * The cards the engine can use, or null when that cannot be known: no engine yet, or it did not answer in time.
   * Never throws. The engine is started at most every half minute, however often this is asked.
   * oldMs: a caller who only wants to know which cards there are takes an older list and so starts the engine less often.
   */
  async list(oldMs = 0): Promise<EngineDevice[] | null> {
    const wait = Math.max(this.everyMs, this.found && !this.found.list.length ? EMPTY_EVERY_MS : 0, this.found ? oldMs : 0);
    if (Date.now() - this.tried >= (this.failed ? Math.max(this.everyMs, EMPTY_EVERY_MS) : wait)) {
      this.asking ??= (async () => {
        const before = this.runs;
        try { this.found = { list: await this.ask(), at: Date.now() }; this.failed = false; } catch { this.failed = this.runs > before; /* the old list stays for a while */ }
        this.tried = Date.now(); this.asking = null;
      })();
    }
    if (this.asking) await this.asking;
    return this.found && Date.now() - this.found.at < Math.max(KEEP_MS, wait * 2) ? this.found.list : null;
  }

  /**
   * The place of a card in Vulkan's own list, which is what GGML_VK_VISIBLE_DEVICES counts in. The engine does not print
   * it, so it is asked for one place after the other, once for each set of cards. Null when it cannot be found out.
   */
  async place(card: EngineDevice): Promise<number | null> {
    const list = await this.list();
    const n = list?.findIndex(d => d.name === card.name && d.totalMb === card.totalMb) ?? -1;
    if (!list || n < 0) return null;
    const of = list.map(d => `${d.name}/${d.totalMb}`).join('|');
    if (this.places?.of !== of) {
      const raw: (EngineDevice | undefined)[] = [];
      try {
        for (let i = 0; i < MOST_CARDS; i++) {
          const one = await this.ask({ [VISIBLE]: String(i) }, true);      // software stand-ins have a place too
          if (!one.length) break;                                            // a place past the end gives an empty list
          raw[i] = one[0];
        }
      } catch { return null; }
      const taken = new Set<number>();
      const byCard = list.map(d => {
        const i = raw.findIndex((r, k) => !taken.has(k) && r?.name === d.name && r.totalMb === d.totalMb);
        if (i < 0) return null;
        taken.add(i); return i;
      });
      this.places = { of, byCard };
    }
    return this.places.byCard[n];
  }
}

/** One list for the whole program, so that measuring and starting engines share what was found. */
export const engineDevices = new EngineDevices();

const MAKERS: Record<string, RegExp> = {
  nvidia: /nvidia|geforce|quadro|\b[rg]tx\b|\bnvk\b/i,
  amd: /\bamd\b|\bati\b|radeon|radv|firepro/i,
  intel: /\bintel\b/i,
};
/** Whose card a name of the engine's list is. */
export function makerOf(name: string): 'nvidia' | 'amd' | 'intel' | 'other' {
  for (const k of ['nvidia', 'amd', 'intel'] as const) if (MAKERS[k].test(name)) return k;
  return 'other';
}

export const tidy = (name: string) => name.replace(/\((r|tm|c)\)/gi, '').replace(/\s+/g, ' ').trim();
/**
 * Graphics inside a processor, told by the name alone. The engine's list does not say it, so this is only used where Linux's
 * files do not describe the card, and only to decide which of several cards is meant.
 */
export const namedBuiltIn = (name: string) => {
  const n = tidy(name);
  if (makerOf(n) === 'intel') return !/\bArc (Pro )?[AB]\d{2,3}|\bDG[12]\b|\bBMG\b|Xe MAX/i.test(n);
  return /Radeon (Vega \d+ |R\d |\d{3}M )?Graphics/i.test(n);
};

const words = (s: string) => s.toLowerCase().replace(/\((r|tm|c)\)/g, ' ').split(/[^a-z0-9]+/).filter(w => w.length > 1 && !['amd', 'ati', 'intel', 'nvidia', 'corporation', 'graphics', 'built', 'in', 'memory', 'shared', 'with', 'the', 'system', 'series'].includes(w));

/**
 * The line of the engine's list that is the measured card. First by the engine's own name when the measurement came
 * from that list, then by maker, by the words of the name, and by the size of its memory. Null when two lines fit
 * equally well: then nothing is said to the engine rather than something wrong.
 */
export function matchCard(reading: Pick<GpuReading, 'kind' | 'name' | 'totalMb' | 'builtIn' | 'card'>, list: EngineDevice[]): EngineDevice | null {
  if (reading.card) return list.find(d => d.name === reading.card && d.totalMb === reading.totalMb) ?? list.find(d => d.name === reading.card) ?? null;
  if (!['nvidia', 'amd', 'intel'].includes(reading.kind)) return null;
  const theirs = list.filter(d => makerOf(d.name) === reading.kind);
  if (theirs.length < 2) return theirs[0] ?? null;
  const want = words(reading.name);
  const fit = (d: EngineDevice) => { const has = new Set(words(d.name)); return want.filter(w => has.has(w)).length; };
  const best = Math.max(...theirs.map(fit)), named = theirs.filter(d => fit(d) === best);
  if (named.length === 1) return named[0];
  const alike = named.filter(d => namedBuiltIn(d.name) === !!reading.builtIn);
  if (alike.length === 1) return alike[0];
  // The same name twice. A card of its own has as much memory in the engine's list as in the system's files, give or take a little.
  if (reading.builtIn) return null;
  const near = named.filter(d => Math.abs(d.totalMb - reading.totalMb) <= Math.max(256, reading.totalMb * 0.06));
  return near.length === 1 ? near[0] : null;
}

/** True for an engine program of a Vulkan build: its folder is named so (see engineFolder). */
export const isVulkanEngine = (exe: string) => exe.split(/[\\/]/).some(s => /-vulkan$/i.test(s));

/**
 * What an engine program must have in its environment so that it works on the card that was measured, and only on that
 * one. Empty when there is nothing to choose or nothing is known: an engine that is not a Vulkan build (CUDA, Metal,
 * processor), one card only, no card, a choice the owner made in the environment, or a card that cannot be told apart.
 * Never throws, and waits at most for a few short runs of the engine.
 */
export async function cardEnv(reading: GpuReading, exe: string, devices: EngineDevices = engineDevices): Promise<Record<string, string>> {
  try {
    if (!isVulkanEngine(exe) || process.env[VISIBLE] !== undefined || reading.kind === 'system' || reading.kind === 'apple') return {};
    const list = await devices.list();
    if (!list || list.length < 2) return {};
    const card = matchCard(reading, list);
    const at = card && await devices.place(card);
    return typeof at === 'number' ? { [VISIBLE]: String(at) } : {};
  } catch { return {}; }
}
