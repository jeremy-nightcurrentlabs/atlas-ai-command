// How warm the graphics card and the processor are, the levels the owner set, and the automatic stop.
// The card's temperature comes with every measurement of its memory (gpu.ts). Windows tells ordinary programs nothing
// useful about the processor's, so there it is read from Libre Hardware Monitor, if the owner runs it on this PC.
// A temperature that cannot be read is said to be missing. It is never guessed, and never counts as cool.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Store } from './store.ts';
import type { Governor } from './governor.ts';
import type { OwnerSwitch } from './switch.ts';
import { log } from './log.ts';

export type Which = 'gpu' | 'cpu';
export type Limits = { warn: number; stop: number; auto: boolean };
export type Level = 'none' | 'ok' | 'warm' | 'hot';      // none: no reading
export type Tripped = { which: Which; c: number; limit: number; at: number };
export type CpuReader = () => Promise<number | null>;

// The card: a desktop card holds itself at about 84. The processor: some are made to run at 95 all day, and all slow themselves down at about 100.
export const DEFAULTS: Record<Which, Limits> = { gpu: { warn: 78, stop: 83, auto: true }, cpu: { warn: 88, stop: 97, auto: true } };
export const LOWEST = 40, HIGHEST = 110;
export const NAMES: Record<Which, string> = { gpu: 'graphics card', cpu: 'processor' };

const IN_A_ROW = 2;              // one odd reading stops nothing
const COOLER = 3;                // a level is left again only this many degrees below it, so nothing flickers
const TOO_OLD_MS = 10_000;       // an older reading says nothing about now
const LOOK_AGAIN_MS = 30_000;    // how often a missing processor reading is looked for again

const sane = (c: unknown): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0 && c < 150;

// ---------- the processor

/** The processor's temperature in what Libre Hardware Monitor serves as data.json, or null. */
export function cpuFromMonitor(tree: unknown): number | null {
  const all: { name: string; c: number }[] = [];
  const walk = (n: any, depth: number) => {
    if (!n || typeof n !== 'object' || depth > 12) return;
    if (n.Type === 'Temperature' && /^\/(intel|amd)?cpu\//i.test(String(n.SensorId))) {
      // The words follow the unit chosen in that program, so the plain number is preferred.
      const said = /(-?\d+(?:[.,]\d+)?)\s*°\s*([CF])/.exec(String(n.Value));
      const c = typeof n.RawValue === 'number' ? n.RawValue : said ? (v => said[2] === 'F' ? (v - 32) / 1.8 : v)(Number(said[1].replace(',', '.'))) : NaN;
      if (sane(c) && !/distance/i.test(String(n.Text))) all.push({ name: String(n.Text), c });
    }
    if (Array.isArray(n.Children)) for (const x of n.Children) walk(x, depth + 1);
  };
  walk(tree, 0);
  for (const best of [/^cpu package$/i, /tctl|tdie/i]) { const hit = all.filter(x => best.test(x.name)); if (hit.length) return Math.max(...hit.map(x => x.c)); }
  return all.length ? Math.max(...all.map(x => x.c)) : null;
}

function fromMonitor(port = 8085): Promise<number | null> {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/data.json', timeout: 1500, agent: false }, res => {
      const parts: Buffer[] = []; let size = 0;
      res.on('data', (d: Buffer) => { size += d.length; if (size > 4_000_000) req.destroy(); else parts.push(d); });
      res.on('end', () => { try { resolve(res.statusCode === 200 ? cpuFromMonitor(JSON.parse(Buffer.concat(parts).toString('utf8'))) : null); } catch { resolve(null); } });
      res.on('close', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

/** Linux tells every program: the hottest sensor of the processor's own driver. */
export function fromLinux(root = '/sys/class/hwmon'): number | null {
  let top: number | null = null;
  try {
    for (const d of fs.readdirSync(root)) {
      try {
        const dir = path.join(root, d);
        if (!/^(coretemp|k10temp|zenpower|cpu_thermal)$/.test(fs.readFileSync(path.join(dir, 'name'), 'utf8').trim())) continue;
        for (const f of fs.readdirSync(dir)) if (/^temp\d+_input$/.test(f)) { const c = Number(fs.readFileSync(path.join(dir, f), 'utf8')) / 1000; if (sane(c)) top = Math.max(top ?? 0, c); }
      } catch { /* that sensor says nothing just now */ }
    }
  } catch { /* no sensors here */ }
  return top;
}

export const readCpu: CpuReader = async () => (process.platform === 'win32' ? fromMonitor() : process.platform === 'linux' ? fromLinux() : null);

// ---------- the levels and the stop

type Deps = { store: Store; governor: Governor; ownerSwitch: OwnerSwitch; cpu?: CpuReader; everyMs?: number };
type Sensor = { c: number | null; at: number; level: Level; over: number; seen: boolean; resting?: boolean };

export class Heat extends EventEmitter {
  private d: Deps;
  private sensors: Record<Which, Sensor> = { gpu: { c: null, at: 0, level: 'none', over: 0, seen: false }, cpu: { c: null, at: 0, level: 'none', over: 0, seen: false } };
  private timer: NodeJS.Timeout | null = null;
  private looking = false;
  private stopping = false;
  private nextCpu = 0;
  tripped: Tripped | null;

  constructor(deps: Deps) {
    super();
    this.d = deps;
    this.tripped = deps.store.getSetting<Tripped | null>('heat.tripped', null);
    if (this.tripped && deps.ownerSwitch.state !== 'paused') this.forget();
    // Opening (or any other position the owner chooses) ends it. If it is still too hot, it is noticed anew.
    deps.ownerSwitch.on('change', this.moved);
  }

  private moved = (state: string) => { if (state !== 'paused' && this.tripped && !this.stopping) this.forget(); };
  private forget() { this.tripped = null; for (const s of Object.values(this.sensors)) s.over = 0; this.d.store.setSetting('heat.tripped', null, 'atlas'); this.emit('change'); }

  start() { if (!this.timer) { this.timer = setInterval(() => this.look().catch(e => log('heat', 'could not look: ' + (e as Error).message)), this.d.everyMs ?? 2000); this.timer.unref(); } }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.d.ownerSwitch.off('change', this.moved); }

  limits(): Record<Which, Limits> {
    const kept = this.d.store.getSetting<Partial<Record<Which, Partial<Limits>>>>('heat.limits', {});
    return { gpu: { ...DEFAULTS.gpu, ...kept.gpu }, cpu: { ...DEFAULTS.cpu, ...kept.cpu } };
  }

  /** The owner's choice. Everything is checked before anything is kept. */
  set(b: any) {
    const next = this.limits();
    if (!b || typeof b !== 'object' || Array.isArray(b) || !Object.keys(b).length) throw bad('Say which levels to change');
    for (const [k, v] of Object.entries<any>(b)) {
      if (k !== 'gpu' && k !== 'cpu') throw bad('Only the graphics card and the processor have levels');
      if (!v || typeof v !== 'object') throw bad('A level is needed');
      const l = { ...next[k] };
      for (const key of ['warn', 'stop'] as const) if (v[key] !== undefined) {
        if (!Number.isInteger(v[key]) || v[key] < LOWEST || v[key] > HIGHEST) throw bad(`A temperature must be a whole number from ${LOWEST} to ${HIGHEST} °C`);
        l[key] = v[key];
      }
      if (v.auto !== undefined) { if (typeof v.auto !== 'boolean') throw bad('The automatic stop is on or off'); l.auto = v.auto; }
      if (l.auto && l.warn >= l.stop) throw bad(`The warning for the ${NAMES[k]} must come before the stop, so it needs a lower number`);
      next[k] = l;
    }
    this.d.store.setSetting('heat.limits', next);
    for (const w of ['gpu', 'cpu'] as const) { this.sensors[w].over = 0; this.sensors[w].level = 'none'; this.judge(w); }
    this.emit('change');
    return this.view();
  }

  private judge(w: Which) {
    const s = this.sensors[w], l = this.limits()[w], was = s.level;
    if (s.c === null) s.level = 'none';
    else if (l.auto && s.c >= l.stop - (was === 'hot' ? COOLER : 0)) s.level = 'hot';
    else if (s.c >= l.warn - (was === 'warm' || was === 'hot' ? COOLER : 0)) s.level = 'warm';
    else s.level = 'ok';
    return s.level !== was;
  }

  /** One look at both temperatures. Called every two seconds. */
  async look() {
    if (this.looking) return;
    this.looking = true;
    try {
      const now = Date.now(), r = this.d.governor.lastReading;
      const got: { w: Which; c: number | null; at: number }[] = [
        { w: 'gpu', c: r && sane(r.tempC) && now - r.at < TOO_OLD_MS ? r.tempC : null, at: r?.at ?? 0 }];
      if (now >= this.nextCpu) {
        const c = await (this.d.cpu ?? readCpu)().catch(() => null);
        const cpu = this.sensors.cpu, ok = sane(c);
        // One missed answer is no reason to say the reading is gone.
        if (ok || !cpu.seen || Date.now() - cpu.at >= TOO_OLD_MS) got.push({ w: 'cpu', c: ok ? c : null, at: ok ? Date.now() : cpu.at });
        if (!ok && Date.now() - cpu.at >= TOO_OLD_MS) this.nextCpu = Date.now() + (this.d.everyMs ?? LOOK_AGAIN_MS);
      }
      let changed = false, hot: Which | null = null;
      for (const g of got) {
        const s = this.sensors[g.w], l = this.limits()[g.w];
        const fresh = g.c !== null && g.at !== s.at;
        changed ||= Math.round(g.c ?? -1) !== Math.round(s.c ?? -1);
        // A card that sleeps because it has nothing to do is not a sensor that stopped working.
        const rested = s.resting, resting = g.w === 'gpu' && g.c === null && !!r?.asleep && now - r.at < TOO_OLD_MS;
        s.resting = resting;
        changed ||= !!rested !== resting;
        if ((s.c === null) !== (g.c === null) && s.seen && !resting && !rested) this.d.governor.tell(g.c === null ? `The temperature of the ${NAMES[g.w]} cannot be read any more${l.auto ? '. The automatic stop cannot work until it can' : ''}` : `The temperature of the ${NAMES[g.w]} can be read again`);
        s.c = g.c;
        if (g.c !== null) { s.at = g.at; s.seen = true; }
        const before = s.level;
        if (this.judge(g.w)) { changed = true; if (s.level === 'warm' && before !== 'hot') this.d.governor.tell(`The ${NAMES[g.w]} is at ${Math.round(s.c!)} °C, above your warning level of ${l.warn} °C`); }
        if (g.c === null || !l.auto || g.c < l.stop) s.over = 0; else if (fresh) s.over++;
        if (s.over >= IN_A_ROW) hot ??= g.w;
      }
      if (changed) this.emit('change');
      // Only Atlas's own work is stopped. A game that heats the card while Atlas rests is not Atlas's to stop.
      if (hot && this.d.ownerSwitch.busyHere()) await this.trip(hot);
    } finally { this.looking = false; }
  }

  private async trip(w: Which) {
    const s = this.sensors[w], limit = this.limits()[w].stop, c = Math.round(s.c!);
    this.stopping = true;
    try {
      const t: Tripped = { which: w, c, limit, at: Date.now() };
      const rep = await this.d.ownerSwitch.tooHot(`the ${NAMES[w]} reached ${c} °C and your limit is ${limit} °C`, () => {
        this.tripped = t;
        this.d.store.setSetting('heat.tripped', t, 'atlas');
        this.d.governor.tell(`Paused by itself: the ${NAMES[w]} reached ${c} °C and your limit is ${limit} °C`);
      });
      if (rep) log('heat', `automatic stop: ${w} at ${c}, limit ${limit}`);
    } finally {
      this.stopping = false;
      s.over = 0;
      if (this.tripped && this.d.ownerSwitch.state !== 'paused') this.forget(); else this.emit('change');
    }
  }

  view() {
    const l = this.limits();
    const one = (w: Which) => { const s = this.sensors[w]; return { c: s.c === null ? null : Math.round(s.c), level: s.level, lost: s.seen && s.c === null && !s.resting, resting: !!s.resting, ...l[w] }; };
    return { gpu: one('gpu'), cpu: one('cpu'), tripped: this.tripped, busy: this.d.ownerSwitch.busyHere(), system: process.platform, lowest: LOWEST, highest: HIGHEST };
  }
}

const bad = (m: string) => Object.assign(new Error(m), { status: 400 });
