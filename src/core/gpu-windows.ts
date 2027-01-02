// Measures a graphics card of any maker on Windows, without the maker's own tools. Windows itself knows every card it
// can draw with (DXGI), how much of each card's memory all programs together hold (the performance counters that Task
// Manager shows) and, for most cards, how warm it is. A small helper program asks Windows: tools/card/AtlasCard.cs,
// where the sources of every number are named. It is built once with the compiler that comes with Windows, started
// once, and answers a line at a time, because the Governor measures every two seconds and before every load: starting
// a program each time would cost half a second of the processor. It needs no administrator rights.
import { execFile, spawn, type ChildProcess } from './programs.ts';
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import type { GpuReading } from './gpu.ts';
import { log } from './log.ts';
import { defaultDataDir } from './paths.ts';

const MB = 1048576;
const LOOK_AGAIN_MS = 10_000;    // how often the warmth of a card that holds nothing is asked for: asking can keep a card awake
const IN_USE_MB = 400;           // more than a card holds by itself
const FIND_MS = 10_000, READ_MS = 2500, BUILD_MS = 60_000;
const REST_MS = 60_000;          // after three failures in a row the helper is left alone this long
const CANNOT = 'The graphics card could not be measured just now';

export const NVIDIA = 0x10de, AMD = 0x1002, INTEL = 0x8086;
// Makers of stand-in adapters: Microsoft (Basic Render Driver, Remote Display Adapter, Hyper-V), VMware, VirtualBox,
// virtio, QEMU, Red Hat (QXL), Parallels, Xen.
const STAND_INS = new Set([0x1414, 0x15ad, 0x80ee, 0x1af4, 0x1234, 0x1b36, 0x1ab8, 0x5853]);
// DXGI_ADAPTER_FLAG: remote 1, software 2. D3DKMT_ADAPTERTYPE: software 4, hybrid discrete 16, hybrid integrated 32,
// indirect display 64, paravirtualized (lent by the computer a virtual machine runs on) 128.
const FLAG_REMOTE = 1, FLAG_SOFTWARE = 2, TYPE_SOFTWARE = 4, TYPE_OWN = 16, TYPE_BUILT_IN = 32, TYPE_INDIRECT = 64, TYPE_VIRTUAL = 128;

/** One adapter as the helper reports it. */
export type WinAdapter = { luid: string; vendor: number; device: number; flags: number; dedicated: number; dedicatedSystem: number; shared: number; type: number | null; uma: boolean | null; name: string };
/** The card Atlas uses. vendor is the maker's number (0x10de NVIDIA, 0x1002 AMD, 0x8086 Intel). */
export type WinCard = { luid: string; name: string; vendor: number; device: number; builtIn: boolean; totalMb: number; dedicated: number; shared: number };
export type WinUsage = { dedicated: number; shared: number; tempC: number | null };
export type WinReading = Omit<GpuReading, 'kind'> & { kind: 'amd' | 'intel' | 'other' };

// ---------- reading what the helper says (no Windows needed)

const whole = (s: string | undefined) => (s !== undefined && /^\d+$/.test(s) ? Number(s) : null);

/** The helper's answer as lines, without the closing "end". Throws when the helper said it could not do it. */
function lines(out: string): string[][] {
  const rows = out.split(/\r?\n/).filter(l => l && l !== 'end').map(l => l.split('\t'));
  const bad = rows.find(r => r[0] === 'error');
  if (bad) throw new Error(`the helper said: ${bad[1] ?? 'nothing'}`);
  return rows;
}

/** The answer to "find". Lines that do not make sense are left out, never repaired. */
export function parseAdapters(out: string): WinAdapter[] {
  const found: WinAdapter[] = [];
  for (const r of lines(out)) {
    if (r[0] !== 'card' || r.length < 11 || !/^[0-9a-f]{8}_[0-9a-f]{8}$/.test(r[1]) || !/^[0-9a-f]{4}$/.test(r[2]) || !/^[0-9a-f]{4}$/.test(r[3])) continue;
    const [flags, dedicated, dedicatedSystem, shared] = [whole(r[4]), whole(r[5]), whole(r[6]), whole(r[7])];
    if (flags === null || dedicated === null || dedicatedSystem === null || shared === null) continue;
    found.push({ luid: r[1], vendor: parseInt(r[2], 16), device: parseInt(r[3], 16), flags, dedicated, dedicatedSystem, shared,
      type: whole(r[8]), uma: r[9] === '1' ? true : r[9] === '0' ? false : null, name: r.slice(10).join(' ').trim() });
  }
  return found;
}

/** Whether an adapter is a real card. Why not, in a few words, when it is not. */
export function notACard(a: WinAdapter): string | null {
  if (a.flags & FLAG_SOFTWARE || (a.type ?? 0) & TYPE_SOFTWARE) return 'drawn by the processor';
  if (a.flags & FLAG_REMOTE || /remote|\brdp/i.test(a.name)) return 'a remote desktop';
  if (STAND_INS.has(a.vendor) || (a.type ?? 0) & TYPE_VIRTUAL || /virtual|basic render|basic display|mirror/i.test(a.name)) return 'a stand-in, not a card';
  if ((a.type ?? 0) & TYPE_INDIRECT) return 'a screen adapter without a card of its own';
  if (a.dedicated + a.shared < 64 * MB) return 'no memory';
  return null;
}

/**
 * Whether the graphics are part of the processor and use ordinary memory. Windows says so itself (UMA). Where it does
 * not, a laptop with two kinds of graphics still names which is which, and otherwise the small memory of its own tells:
 * built-in graphics keep well under a gigabyte for themselves, and no card worth using has that little.
 */
export function isBuiltIn(a: WinAdapter): boolean {
  if (a.uma !== null) return a.uma;
  if (a.type !== null && a.type & TYPE_BUILT_IN) return true;
  if (a.type !== null && a.type & TYPE_OWN) return false;
  return a.dedicated < 1024 * MB;
}

/** The card to use: one of its own before graphics built into the processor, and of several the one with the most memory. */
export function chooseCard(adapters: WinAdapter[]): WinCard | null {
  const seen = new Set<string>();
  const cards = adapters.filter(a => !notACard(a) && !seen.has(a.luid) && seen.add(a.luid)).map(a => {
    const builtIn = isBuiltIn(a);
    return { luid: a.luid, name: a.name || (builtIn ? 'Graphics' : 'Graphics card'), vendor: a.vendor, device: a.device, builtIn,
      totalMb: Math.round((builtIn ? a.dedicated + a.shared : a.dedicated) / MB), dedicated: a.dedicated, shared: a.shared };
  });
  return cards.sort((a, b) => Number(a.builtIn) - Number(b.builtIn) || b.dedicated - a.dedicated)[0] ?? null;
}

/**
 * The answer to "read", for one card. Windows names each counter after the card's number, such as
 * luid_0x00000000_0x0000C5D3_phys_0. Throws when the card is not among them: the caller never puts a guess in its place.
 */
export function parseUsage(out: string, luid: string): WinUsage {
  const [high, low] = luid.split('_').map(h => parseInt(h, 16));
  let dedicated: number | null = null, shared = 0, tempC: number | null = null;
  for (const r of lines(out)) {
    if (r[0] === 'temp') {
      // Tenths of a degree. Nothing, or a number no card can have, means the card does not tell.
      const t = whole(r[1]);
      if (t !== null && t >= 50 && t <= 1500) tempC = t / 10;
      continue;
    }
    if (r[0] !== 'dedicated' && r[0] !== 'shared') continue;
    const m = /luid_0x([0-9a-f]+)_0x([0-9a-f]+)/i.exec(r[1] ?? ''), v = whole(r[2]);
    if (!m || v === null || parseInt(m[1], 16) !== high || parseInt(m[2], 16) !== low) continue;
    if (r[0] === 'dedicated') dedicated = (dedicated ?? 0) + v; else shared += v;
  }
  if (dedicated === null) throw new Error('Windows no longer lists this card');
  return { dedicated, shared, tempC };
}

/** One measurement from what the card holds. ramFreeMb: the ordinary memory other programs leave. */
export function readingOf(card: WinCard, u: WinUsage, ramFreeMb: number): WinReading {
  const kind = card.vendor === AMD ? 'amd' : card.vendor === INTEL ? 'intel' : 'other';
  const at = Date.now(), temp = u.tempC === null ? {} : { tempC: u.tempC };
  if (card.builtIn) {
    // It has a small part of ordinary memory for itself and borrows more when needed. What it can really get depends on
    // what other programs leave, so these numbers are never called exact.
    const free = Math.max(0, card.dedicated - u.dedicated) + Math.min(Math.max(0, card.shared - u.shared), ramFreeMb * MB);
    const freeMb = Math.min(card.totalMb, Math.round(free / MB));
    return { kind, name: `${card.name} (built in, memory shared with the system)`, builtIn: true, totalMb: card.totalMb, freeMb, usedMb: card.totalMb - freeMb, exact: false, at, ...temp };
  }
  const usedMb = Math.min(card.totalMb, Math.round(u.dedicated / MB));
  return { kind, name: card.name, totalMb: card.totalMb, usedMb, freeMb: card.totalMb - usedMb, exact: true, at, ...temp };
}

// ---------- the helper program

type Program = { cmd: string; args: string[] };
type Waiting = { child: ChildProcess; out: string; done: (out: string) => void; fail: (e: Error) => void; timer: NodeJS.Timeout };

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => err ? reject(new Error(String(stdout).trim().split(/\r?\n/)[0] || err.message)) : resolve(String(stdout))));
}

export const HELPER_SOURCE = path.resolve(import.meta.dirname, '..', '..', 'tools', 'card', 'AtlasCard.cs');

/** Builds the helper where Atlas keeps its data, once for each version of it. Throws with the reason when that cannot be done. */
export async function buildHelper(dir = path.join(defaultDataDir(), 'helpers')): Promise<string> {
  if (process.platform !== 'win32') throw new Error('this is not Windows');
  const source = fs.readFileSync(HELPER_SOURCE);
  const exe = path.join(dir, `atlas-card-${crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)}.exe`);
  if (fs.existsSync(exe)) return exe;
  const win = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
  const csc = ['Framework64', 'Framework'].map(fw => path.join(win, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe')).find(p => fs.existsSync(p));
  if (!csc) throw new Error('the .NET Framework 4 compiler is missing');
  fs.mkdirSync(dir, { recursive: true });
  const fresh = path.join(dir, `atlas-card-${crypto.randomBytes(4).toString('hex')}.tmp.exe`);
  try {
    await run(csc, ['-nologo', '-target:exe', '-optimize+', `-out:${fresh}`, HELPER_SOURCE], BUILD_MS);
    fs.renameSync(fresh, exe);
  } finally { fs.rmSync(fresh, { force: true }); }
  // Helpers of earlier versions are of no use any more.
  for (const f of fs.readdirSync(dir)) if (/^atlas-card-[0-9a-f]{16}\.exe$/.test(f) && path.join(dir, f) !== exe) try { fs.rmSync(path.join(dir, f), { force: true }); } catch { /* still running somewhere */ }
  return exe;
}

/**
 * The one helper process. It is asked one thing at a time and every question has a time limit. If it dies or does not
 * answer in time it is stopped, and started again for the next question. It ends when Atlas ends, however that
 * happens, because it stops by itself as soon as nobody holds its input, and it never keeps Atlas from closing.
 */
export class CardHelper {
  private child: ChildProcess | null = null;
  private waiting: Waiting | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private restUntil = 0;
  private said = '';
  private closed = false;
  private program: (plain: boolean) => Promise<Program>;
  /** Without the three things about a card the helper asks Windows in less usual ways, after it died asking them. */
  plain = false;

  /** program: what to start. Only tests give another one. */
  constructor(program?: (plain: boolean) => Promise<Program>) {
    this.program = program ?? (async plain => ({ cmd: await buildHelper(), args: plain ? ['--plain'] : [] }));
  }

  /** The number of the running helper process, if one runs. */
  get pid(): number | null { return this.child?.pid ?? null; }

  /** Says once why there is no measuring, not every two seconds. */
  private tell(why: string) {
    if (why === this.said) return;
    this.said = why;
    log('gpu', `Windows cannot be asked about the graphics card: ${why}`);
  }

  private async start(): Promise<ChildProcess> {
    if (this.child) return this.child;
    const p = await this.program(this.plain);
    if (this.closed) throw new Error('closed');
    const child = spawn(p.cmd, p.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const gone = (why: string) => {
      if (this.child === child) this.child = null;
      // Windows tells late that a helper stopped for being too slow has ended: by then the question may be another helper's.
      const w = this.waiting;
      if (w?.child === child) { this.waiting = null; clearTimeout(w.timer); w.fail(new Error(why)); }
    };
    child.on('error', e => gone(`the helper did not start (${(e as NodeJS.ErrnoException).code ?? e.message})`));
    child.on('exit', () => gone('the helper stopped'));
    child.stdin!.on('error', () => { /* it is gone: "exit" says so */ });
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (d: string) => {
      const w = this.waiting;
      if (!w || this.child !== child) return;
      w.out += d;
      if (w.out.length > 1_000_000) { child.kill(); return; }
      if (/(^|\n)end\r?\n$/.test(w.out)) { this.waiting = null; clearTimeout(w.timer); w.done(w.out); }
    });
    // A helper that waits for the next question must not keep Atlas open.
    child.unref();
    (child.stdin as unknown as { unref?: () => void }).unref?.();
    (child.stdout as unknown as { unref?: () => void }).unref?.();
    this.child = child;
    return child;
  }

  /** One question, one answer. Throws when there is none in time. */
  ask(question: string, timeoutMs: number): Promise<string> {
    const next = this.queue.then(async () => {
      if (this.closed) throw new Error('closed');
      if (Date.now() < this.restUntil) throw new Error(this.said || 'the helper keeps failing');
      try {
        const child = await this.start();
        const out = await new Promise<string>((done, fail) => {
          // This timer is the only thing that keeps Atlas open for the helper, and only until its time is up.
          const timer = setTimeout(() => { if (this.waiting?.timer === timer) this.waiting = null; if (this.child === child) this.child = null; child.kill(); fail(new Error('the helper did not answer in time')); }, timeoutMs);
          this.waiting = { child, out: '', done, fail, timer };
          if (child.exitCode !== null || !child.stdin!.writable) { this.waiting = null; clearTimeout(timer); if (this.child === child) this.child = null; fail(new Error('the helper stopped')); return; }
          child.stdin!.write(question + '\n');
        });
        this.failures = 0;
        return out;
      } catch (e) {
        if (++this.failures >= 3) { this.failures = 0; this.restUntil = Date.now() + REST_MS; }
        throw e;
      }
    });
    this.queue = next.catch(() => { /* the next question is asked all the same */ });
    return next;
  }

  /** The card to use, or null with the reason logged. Never throws. */
  async find(): Promise<WinCard | null> {
    for (const again of [false, true]) {
      try {
        const adapters = parseAdapters(await this.ask('find', FIND_MS));
        const card = chooseCard(adapters);
        if (!card) this.tell(adapters.length ? `none of the ${adapters.length} adapters it lists is a card (${[...new Set(adapters.map(a => notACard(a)).filter(Boolean))].join(', ')})` : 'it lists no card');
        if (!card) return null;
        // A card counts only if it can be measured too: on a Windows without these counters it would fail at every load.
        this.held = 0;
        await this.usage(card);
        this.said = '';
        return card;
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        // It died while asking: once more, without the less usual questions.
        if (!again && !this.plain && why === 'the helper stopped' && !this.closed) { this.plain = true; continue; }
        this.tell(why);
        return null;
      }
    }
    return null;
  }

  private warm: { luid: string; c: number | null; at: number } | null = null;
  private held = 0;

  /** One measurement. Throws when the card cannot be measured. */
  async measure(card: WinCard, ramFreeMb = Math.round(os.freemem() / MB)): Promise<WinReading> {
    let usage: WinUsage;
    try {
      usage = await this.usage(card);
    } catch (e) {
      // After its driver was replaced, Windows gives the same card a new number. Only the very same card is taken.
      const now = e instanceof Error && e.message === 'Windows no longer lists this card' ? await this.find() : null;
      if (!now || now.luid === card.luid || now.vendor !== card.vendor || now.device !== card.device || now.dedicated !== card.dedicated) { log('gpu', `the graphics card gave no measurement: ${e instanceof Error ? e.message : e}`); throw new Error(CANNOT); }
      card.luid = now.luid;
      try { usage = await this.usage(card); } catch { throw new Error(CANNOT); }
    }
    this.held = usage.dedicated + (card.builtIn ? usage.shared : 0);
    return readingOf(card, usage, ramFreeMb);
  }

  private async usage(card: WinCard): Promise<WinUsage> {
    // Asking how warm it is can keep a card awake that has nothing to do, so such a card is asked only now and then.
    const known = this.warm?.luid === card.luid ? this.warm : null;
    const askTemp = !known || this.held > IN_USE_MB * MB || Date.now() - known.at >= LOOK_AGAIN_MS;
    const u = parseUsage(await this.ask(`read ${card.luid}${askTemp ? ' temp' : ''}`, READ_MS), card.luid);
    if (askTemp) this.warm = { luid: card.luid, c: u.tempC, at: Date.now() };
    return { ...u, tempC: askTemp ? u.tempC : known!.c };
  }

  /** Stops the helper. A question that waits fails. */
  close() {
    this.closed = true;
    const c = this.child;
    this.child = null;
    if (c) { try { c.stdin?.end(); } catch { /* gone already */ } c.kill(); }
  }
}

let helper: CardHelper | null = null;
function shared(): CardHelper {
  if (!helper) {
    helper = new CardHelper();
    // Closing its input already ends it. This is for the case that Atlas ends in the middle of a question.
    process.once('exit', () => helper?.close());
  }
  return helper;
}

/** The graphics card of this Windows PC, of any maker, or null (with the reason in the log) when none can be measured. */
export async function findWindowsCard(): Promise<WinCard | null> {
  if (process.platform !== 'win32') return null;
  return shared().find();
}

/** One measurement of that card. Throws when it cannot be measured: the caller never puts a guess in its place. */
export function measureWindows(card: WinCard): Promise<WinReading> {
  return shared().measure(card);
}

/** Stops the helper program now. It is started again if a card is asked about later. */
export function closeWindows() {
  helper?.close();
  helper = null;
}
