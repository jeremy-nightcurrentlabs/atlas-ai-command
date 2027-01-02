// Starts the test room (src/marker/room.cjs), gives it work to mark, and closes it again.
//
// The room is a second Electron process with Chromium's sandbox on. It is used for many markings and closed after a couple of
// idle minutes. When it hangs, crashes or takes too long it is stopped and a new one is started for what was left.
import { spawn, type ChildProcess } from '../programs.ts';
import { createRequire } from 'node:module';
import fs, { chooser } from '../rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FLATPAK, inFlatpak } from '../startup.ts';
import { BASICS, LIMITS, type BasicId, type Check, type Marked, type Marker, type MarkRequest, type Report } from './types.ts';

const ROOM = fileURLToPath(new URL('../../marker/room.cjs', import.meta.url));
const START_MS = 40_000, QUIET_MS = 15_000, IDLE_MS = 120_000, CAN_AGAIN_MS = 60_000, RETIRE_AFTER = 400;

/** The Electron program: the one this runs in, or the one in node_modules. */
export function findElectron(): string | null {
  if (process.versions.electron) return process.execPath;
  try { const p = createRequire(import.meta.url)('electron') as unknown; return typeof p === 'string' && fs.existsSync(p) ? p : null; } catch { return null; }
}

/** The packed app starts only itself, whatever file it is given: src/desktop/main.cjs then opens the room. */
const isPacked = (exe: string) => !!process.versions.electron && ['app', 'app.asar'].some(d => fs.existsSync(path.join(path.dirname(exe), 'resources', d)) || fs.existsSync(path.join(path.dirname(exe), '..', 'Resources', d)));

type FromRoom = { t: string; id?: number; n?: number; why?: string; room?: string; cores?: number; marked?: { ok: boolean; why?: string; at?: number; saw?: string }; basics?: Marked[]; errors?: string[]; asked?: string[]; picture?: string; froze?: boolean };
class RoomTrouble extends Error { }

class Room {
  readonly child: ChildProcess; readonly dir: string; name = ''; cores = 4; dead = false; used = 0; private noise = ''; private heard = Date.now();
  onMessage: ((m: FromRoom) => void) | null = null; onDead: (() => void) | null = null;
  private readonly gone: Promise<void>;
  constructor(electron: string) {
    for (const f of chooser.readdirSync(os.tmpdir()).filter(f => f.startsWith('atlas-room-'))) { const d = path.join(os.tmpdir(), f); try { if (Date.now() - fs.statSync(d).mtimeMs > 2 * 86_400_000) fs.rmSync(d, { recursive: true, force: true }); } catch { /* somebody else's */ } }   // left by an Atlas that was cut off
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-room-'));
    // Only what a program needs to start. Above all not ELECTRON_RUN_AS_NODE (it must be Electron), not ELECTRON_DISABLE_SANDBOX, and no keys.
    const env: Record<string, string> = { ATLAS_ROOM_DIR: this.dir };
    for (const k of ['PATH', 'Path', 'LANG', 'SystemRoot', 'SYSTEMROOT', 'windir', 'SystemDrive', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'LD_LIBRARY_PATH', 'FONTCONFIG_FILE']) if (process.env[k] !== undefined) env[k] = process.env[k]!;
    if (process.platform === 'linux') Object.assign(env, { HOME: this.dir, XDG_CONFIG_HOME: this.dir, XDG_CACHE_HOME: this.dir, XDG_DATA_HOME: this.dir, DBUS_SESSION_BUS_ADDRESS: 'disabled:' });
    // In a Flatpak the sandbox of the room is made by Flatpak, which is asked over this line.
    const flatpak = isPacked(electron) && inFlatpak();
    if (flatpak) for (const k of ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'FLATPAK_ID']) if (process.env[k]) env[k] = process.env[k]!;
    else if (process.env.HOME) env.HOME = process.env.HOME;
    // On Linux without any screen: the same way everywhere, so it also works on a machine that has none.
    const args = [...(process.platform === 'linux' ? ['--ozone-platform=headless', '--ozone-override-screen-size=1280,800'] : []), '--user-data-dir=' + this.dir, isPacked(electron) ? '--proof-room' : ROOM];
    this.child = spawn(flatpak ? FLATPAK.start : electron, args, { env, cwd: this.dir, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    this.child.stderr?.on('data', (d: Buffer) => { this.noise = (this.noise + d.toString()).slice(-4000); });
    this.child.on('message', m => { this.heard = Date.now(); this.onMessage?.(m as FromRoom); });
    this.gone = new Promise(r => { const end = () => { if (this.dead) return; this.dead = true; this.onDead?.(); void this.sweep().then(r); }; this.child.once('exit', end); this.child.once('error', e => { this.noise += String(e.message); end(); }); });
    this.child.unref(); this.child.channel?.unref(); (this.child.stderr as unknown as { unref?: () => void } | null)?.unref?.();
  }
  private sweep() { return fs.promises.rm(this.dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => { /* the computer empties its temporary folder itself */ }); }   // Windows lets go of files a little later
  quietFor() { return Date.now() - this.heard; }
  fresh() { this.heard = Date.now(); }
  send(m: unknown) { try { this.child.send(m as object, () => { /* a closed channel shows up as an exit */ }); } catch { /* same */ } }
  start(): Promise<void> {
    return new Promise((yes, no) => {
      const t = setTimeout(() => { fin(); void this.stop(); no(new RoomTrouble('The test room did not start in time.')); }, START_MS);
      const fin = () => { clearTimeout(t); this.onMessage = this.onDead = null; };
      this.onMessage = m => {
        if (m.t === 'hello') { fin(); this.name = String(m.room).slice(0, 80); this.cores = Number(m.cores) || 4; yes(); }
        else if (m.t === 'cannot') { fin(); void this.stop(); no(new RoomTrouble('The test room does not work on this PC: ' + String(m.why).slice(0, 300))); }
      };
      this.onDead = () => { fin(); no(new RoomTrouble(this.whyNot())); };
      if (this.dead) this.onDead();
    });
  }
  private whyNot(): string {
    const n = this.noise;
    if (/no usable sandbox|sandbox helper binary|namespace sandbox|chrome-sandbox|setuid sandbox/i.test(n)) return 'The test room only opens work in a sandbox, and this Linux does not let Atlas make one (unprivileged user namespaces are switched off).';
    if (/running as root without --no-sandbox/i.test(n)) return 'The test room does not run while Atlas is started as root (administrator). Start Atlas as an ordinary user.';
    if (/shared librar/i.test(n)) return 'The test room needs a system file this PC does not have: ' + (/libraries: (\S+?):/.exec(n)?.[1] ?? 'a library') + '.';
    if (/ENOENT|EACCES/.test(n)) return 'The test room could not be started: the Electron program is missing or may not be run.';
    return 'The test room closed right after starting.';
  }
  /** Asks it to leave, and stops it when it does not. Resolves when it is gone. */
  async stop(hard = false): Promise<void> {
    if (this.dead) return this.gone;
    if (!hard) this.send({ t: 'end' });
    const t = setTimeout(() => this.child.kill('SIGKILL'), hard ? 0 : 1500); this.child.ref();
    await this.gone; clearTimeout(t);
  }
}

const stepMs = (c: Check) => c.steps.reduce((a, s) => a + ('do' in s ? s.do === 'wait' ? s.ms : s.do === 'press' ? ((s.holdMs ?? 0) + 250) * (s.times ?? 1) : s.do === 'click' ? 250 * (s.times ?? 1) : s.do === 'reopen' ? 6000 : 1500 : 2500 + ('see' in s && s.see !== 'changed' && s.see !== 'moved' ? s.within ?? 0 : 0)), 0);

// The room gets nothing it was not made for, whatever the caller read from a file.
function clamp(c: Check): Check {
  const n = (v: unknown, max: number, d = 0) => Math.max(0, Math.min(max, Number.isFinite(Number(v)) ? Number(v) : d));
  return { id: c.id, says: c.says, steps: c.steps.slice(0, LIMITS.steps).map(s => 'do' in s && s.do === 'wait' ? { ...s, ms: n(s.ms, LIMITS.waitMs) }
    : 'do' in s && s.do === 'click' ? { ...s, times: n(s.times ?? 1, LIMITS.times, 1) } : 'do' in s && s.do === 'press' ? { ...s, times: n(s.times ?? 1, LIMITS.times, 1), holdMs: n(s.holdMs ?? 0, LIMITS.holdMs) }
      : 'do' in s && s.do === 'drag' ? { ...s, to: typeof s.to === 'number' ? n(s.to, 100) : String(s.to) } : 'do' in s && s.do === 'type' ? { ...s, text: String(s.text).slice(0, LIMITS.text) } : 'see' in s && s.see !== 'changed' && s.see !== 'moved' && s.within ? { ...s, within: n(s.within, LIMITS.withinMs) } : s) };
}

export function makeMarker(o: { electron?: string } = {}): Marker {
  let room: Room | null = null, starting: Promise<Room> | null = null, idle: NodeJS.Timeout | null = null, closed = false, jobId = 0;
  let line: Promise<unknown> = Promise.resolve(), cannot: { why: string; at: number } | null = null;
  const live = new Set<Room>();
  const rest = () => { if (idle) clearTimeout(idle); idle = setTimeout(() => { const r = room; room = null; void r?.stop(); }, IDLE_MS); idle.unref(); };

  async function get(): Promise<Room> {
    if (closed) throw new RoomTrouble('The test room is closed.');
    if (idle) clearTimeout(idle);
    if (room && !room.dead && room.used < RETIRE_AFTER) return room;
    if (room) { void room.stop(); room = null; }
    return starting ??= (async () => {
      if (!fs.existsSync(ROOM)) throw new RoomTrouble('The test room is not in this copy of Atlas, which came from npm. It is part of the Atlas app, which you can download from atlasaicommand.com.');
      const bin = o.electron ?? findElectron();
      if (!bin || !fs.existsSync(bin)) throw new RoomTrouble('The test room needs the desktop part of Atlas (Electron), which is not installed here. Run "npm install" in the Atlas folder.');
      let r: Room; try { r = new Room(bin); } catch (e) { throw new RoomTrouble('The test room could not be started: ' + (e as Error).message); }
      live.add(r); try { await r.start(); } catch (e) { cannot = { why: (e as Error).message, at: Date.now() }; await r.stop(true); live.delete(r); throw e; }
      cannot = null; void r.child.once('exit', () => { live.delete(r); });
      if (closed) { await r.stop(true); throw new RoomTrouble('The test room is closed.'); }
      return room = r;
    })().finally(() => { starting = null; });
  }

  type Got = { basics?: Marked[]; picture?: string; errors: Set<string>; asked: Set<string>; checks: Map<number, { ok: boolean; why?: string; at?: number; saw?: string }>; froze: string; enough?: boolean };
  // One go at what is left (-1 is the basics). Returns the ones that were open when the room was lost, or [] when all went well.
  function go(r: Room, q: MarkRequest, left: Set<number>, got: Got, atOnce: number, signal?: AbortSignal): Promise<number[]> {
    return new Promise((yes, no) => {
      const id = ++jobId, open = new Set<number>(), checks = [...left].filter(n => n >= 0).map(n => ({ n, check: clamp(q.checks[n]) }));
      const end = Date.now() + 30_000 + (15_000 * (checks.length + 1) + checks.reduce((a, c) => a + stepMs(c.check), 0)) / Math.max(1, atOnce);
      const fin = () => { clearInterval(t); r.onMessage = r.onDead = null; signal?.removeEventListener('abort', stop); };
      const lost = () => { fin(); yes([...open].length ? [...open] : [...left].slice(0, 1)); };
      const stop = () => { fin(); r.send({ t: 'stop', id }); no(signal!.reason ?? new Error('stopped')); };
      const t = setInterval(() => { if (Date.now() > end || r.quietFor() > QUIET_MS) { r.onDead = null; void r.stop(true).then(lost); clearInterval(t); } }, 500);
      signal?.addEventListener('abort', stop, { once: true });
      r.onDead = lost;
      r.onMessage = m => {
        if (m.id !== id) return;
        if (m.t === 'began') open.add(m.n!);
        else if (m.t === 'done' && left.has(m.n!)) {
          open.delete(m.n!); left.delete(m.n!); r.used++;
          for (const e of m.errors ?? []) if (got.errors.size < 20) got.errors.add(String(e).slice(0, 300));
          for (const a of m.asked ?? []) if (got.asked.size < 20) got.asked.add(String(a).slice(0, 200));
          if (m.n === -1) { got.basics = m.basics; got.picture = m.picture; }
          else { got.checks.set(m.n!, m.marked!); if (m.froze && !got.froze) got.froze = m.marked?.why ?? ''; }
          if (q.firstFail && (m.n === -1 ? m.basics?.some(b => !b.ok) : !m.marked?.ok)) { got.enough = true; fin(); r.send({ t: 'stop', id }); yes([]); }
        }
        else if (m.t === 'broke') { fin(); no(new RoomTrouble('The test room had a fault of its own: ' + m.why)); }
        else if (m.t === 'end') { fin(); yes([]); }
      };
      r.fresh(); if (r.dead) { lost(); return; }
      r.send({ t: 'job', id, work: { kind: q.work.kind, content: q.work.content }, names: q.names.slice(0, LIMITS.names), checks, basics: left.has(-1), picture: !!q.picture, atOnce });
    });
  }

  async function mark(q: MarkRequest, signal?: AbortSignal): Promise<Report> {
    signal?.throwIfAborted(); const from = Date.now(), fn = q.work.kind === 'functions';
    const ids = (Object.keys(BASICS) as BasicId[]).filter(b => !(fn && b === 'shows'));
    if (Buffer.byteLength(q.work.content) > LIMITS.fileBytes) { const why = 'The file is too big to be opened.'; return { basics: ids.map(id => ({ id, ok: false, why })), checks: q.checks.map(c => ({ id: c.id, ok: false, why })), errors: [], ms: 0, room: room?.name ?? 'Atlas test room 1' }; }
    const got: Got = { errors: new Set(), asked: new Set(), checks: new Map(), froze: '' }, left = new Set<number>([-1, ...q.checks.map((_, i) => i)]);
    const HARD = 'The test room had to be closed while trying this: the work used up too much of the PC, or froze completely.';
    let r = await get(), deaths = 0; const atOnce = Math.max(2, Math.min(6, r.cores + 2));
    while (left.size) {
      signal?.throwIfAborted();
      const open = await go(r, q, left, got, deaths ? 1 : atOnce, signal);
      if (!left.size || got.enough) break;
      if (!open.length) { throw new RoomTrouble('The test room did not finish its marking.'); }
      // The room was lost. The first time it can be any of the ones that were open, so they are all tried again, one by one. After that it is clear which.
      if (deaths++) for (const n of deaths > 3 ? [...left] : open) { left.delete(n); if (n < 0) got.basics = ids.map(id => ({ id, ok: false, why: HARD })); else got.checks.set(n, { ok: false, why: HARD }); if (!got.froze) got.froze = HARD; }
      if (left.size) r = await get();
    }
    const basics = ids.map(id => { const b = got.basics?.find(x => x.id === id); return { id, ok: b?.ok === true, ...(b?.why ? { why: String(b.why).slice(0, 1000) } : {}) } as Marked; });
    const spoil = (id: BasicId, why: string) => { const b = basics.find(x => x.id === id)!; if (b.ok) { b.ok = false; b.why = why; } };
    if (got.froze) spoil('answers', got.froze);
    if (got.asked.size) spoil('alone', 'While it was used, it asked for ' + [...got.asked].slice(0, 4).join(', ') + '. Everything must be inside the one file.');
    return { basics, checks: q.checks.map((c, i) => { const m = got.checks.get(i); return { id: c.id, ok: m?.ok === true, ...(m?.why ? { why: String(m.why).slice(0, 1000) } : {}), ...(m?.saw ? { at: Number(m.at), saw: String(m.saw).slice(0, 400) } : {}) }; }),
      errors: [...got.errors], ...(got.picture && q.picture ? { picture: got.picture } : {}), ms: Date.now() - from, room: r.name };
  }

  return {
    async can() {
      if (cannot && Date.now() - cannot.at < CAN_AGAIN_MS) return { can: false, why: cannot.why };
      try { await get(); rest(); return { can: true }; } catch (e) { cannot = { why: (e as Error).message, at: Date.now() }; return { can: false, why: cannot.why }; }
    },
    // One after the other: a marking already uses several pages at once.
    mark(q, signal) { const p = line.then(() => mark(q, signal)); line = p.then(rest, rest); return p; },
    async close() { closed = true; if (idle) clearTimeout(idle); room = null; await Promise.all([...live].map(r => r.stop(true))); live.clear(); },
  };
}
