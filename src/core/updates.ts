// New versions of Atlas, from the releases page on GitHub.
//
// Looking happens when the owner presses "Look for a new version", and once a day only after they said yes to that.
// Downloading and installing each need a press. A download is compared with the size and the fingerprint GitHub lists for
// that release: this proves the file arrived whole and is the one on the page. The files are not signed, so it proves no more.
//
// How a version is put in place depends on how this copy was installed:
//   deb       a small script of the package, started through the system's own password window (tools/installer/install-update)
//   appimage  the new file takes the place of the old one
//   setup     Windows: the window closes, and the Setup file does the rest
//   server    a .deb without a window: Atlas downloads it, and the owner types one line
//   npm       started with npx, or installed with npm: the owner types one line
//   snap      snapd puts new versions in place by itself; Atlas only says so
//   flatpak   the owner downloads the new .flatpak file from the releases page
//   mac       the owner downloads the new .dmg from the releases page
//   source, service, other: Atlas says that there is a newer version, and where
import { names as fs, forMoment } from './rooms/fs.ts';
import path from 'node:path';
import { spawn } from './programs.ts';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { APP_VERSION, NUMBER, newer } from './app.ts';
import { sha256File } from './engines/fetch.ts';
import { PROGRAM_DIR, SNAP, inFlatpak, inServiceMode } from './startup.ts';

const REPO = 'jeremy-nightcurrentlabs/atlas-ai-command';
export const PAGE = `https://github.com/${REPO}/releases`;
export const DEB_SCRIPT = '/usr/lib/atlas-ai-command/install-update';
const DAY = 86_400_000;

export type Kind = 'deb' | 'appimage' | 'setup' | 'server' | 'npm' | 'snap' | 'flatpak' | 'mac' | 'source' | 'service' | 'other';
export type Release = { version: string; notes: string; page: string; file: { name: string; url: string; bytes: number; sha256: string } | null };
export type ToDesktop = (m: { do: 'restart' } | { do: 'setup'; file: string }) => void;
export type UpdatesView = { version: string; kind: Kind; found: string | null; megabytes: number; page: string; ready: boolean; doing: string | null; percent: number | null; problem: string | null; line: string | null; lookedAt: number | null };

/** How this copy was installed. */
export function kindOf(o: { root?: string; env?: NodeJS.ProcessEnv; platform?: string; arch?: string; desktop?: boolean; byDpkg?: boolean; dpkg?: string; bySetup?: boolean; flatpak?: boolean } = {}): Kind {
  const root = o.root ?? PROGRAM_DIR, env = o.env ?? process.env, platform = o.platform ?? process.platform;
  if (inServiceMode(env)) return 'service';
  if (/[\\/]node_modules[\\/]atlas-ai-command$/.test(root)) return 'npm';
  if (platform === 'darwin' && root.endsWith('.app/Contents/Resources/app')) return 'mac';
  if (!/[\\/]resources[\\/]app$/.test(root)) return 'source';
  if (platform === 'linux' && SNAP.test(root)) return 'snap';
  if (platform === 'linux' && inFlatpak(root, o.flatpak)) return 'flatpak';
  if (!['x64', 'arm64'].includes(o.arch ?? process.arch)) return 'other';
  // The Setup file leaves a program for removing Atlas beside it. A copy that was only unpacked has none, and replaces nothing by itself.
  if (platform === 'win32') return o.desktop && (o.bySetup ?? fs.existsSync(path.join(root, '..', '..', 'Uninstall Atlas AI Command.exe'))) ? 'setup' : 'other';
  if (platform !== 'linux') return 'other';
  // Both are set by the AppImage itself. They count only when this program really lies in it, and not when it was started from another one.
  if (env.APPIMAGE && env.APPDIR && root.startsWith(path.posix.resolve(env.APPDIR) + '/')) return o.desktop ? 'appimage' : 'other';
  if (root.startsWith('/opt/') && (o.byDpkg ?? fs.existsSync(o.dpkg ?? '/var/lib/dpkg/info/atlas-ai-command.list'))) return o.desktop ? 'deb' : 'server';
  return 'other';
}

/** The names of the files, as tools/installer/config.cjs makes them. Every Atlas out there looks for these, so they never change. */
const fileName = (kind: Kind, v: string, arch: string) => {
  const arm = arch === 'arm64';
  if (kind === 'deb' || kind === 'server') return `Atlas-${v}-${arm ? 'arm64' : 'amd64'}.deb`;
  if (kind === 'appimage') return `Atlas-${v}-${arm ? 'arm64' : 'x86_64'}.AppImage`;
  return kind === 'setup' ? `Atlas-Setup-${v}${arm ? '-arm64' : ''}.exe` : '';
};

/** The newest release that is newer than this version. Someone on a finished version is not offered a beta. */
export function pick(list: unknown, mine: string, kind: Kind, page = PAGE, arch: string = process.arch): Release | null {
  if (!Array.isArray(list)) throw new Error('GitHub gave an answer Atlas does not understand.');
  let best: any = null, v = '';
  for (const r of list) {
    const n = typeof r?.tag_name === 'string' && r.tag_name.startsWith('v') ? r.tag_name.slice(1) : '';
    if (r?.draft !== false || !NUMBER.test(n) || !newer(n, mine) || (n.includes('-beta.') && !mine.includes('-beta.')) || (best && !newer(n, v))) continue;
    best = r; v = n;
  }
  if (!best) return null;
  const name = fileName(kind, v, arch), a = name && Array.isArray(best.assets) ? best.assets.find((x: any) => x?.name === name) : null;
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(a?.digest ?? '')?.[1];
  // The address is put together here and not taken from the answer.
  const file = a && sha256 && Number.isSafeInteger(a.size) && a.size > 0 && a.size < 8e9 ? { name, url: `${page}/download/v${v}/${name}`, bytes: a.size, sha256 } : null;
  // Only what changed: the rest of the text explains how to install by hand.
  const body = String(best.body ?? '').slice(0, 60_000), notes = /^## What changed\s*\n([\s\S]*?)(?=^## |^\*\*This is a beta|$(?![\s\S]))/m.exec(body)?.[1] ?? '';
  return { version: v, notes: notes.trim().slice(0, 12_000), page: `${page}/tag/v${v}`, file };
}

/** What to type for a version from npm: the way this copy was started, with npm or with pnpm. A beta has the name "next" there. */
export const npmLine = (v: string, root = PROGRAM_DIR) => `${/[\\/]_npx[\\/]/.test(root) ? 'npx' : /[\\/]dlx[\\/].*[\\/]\.pnpm[\\/]/.test(root) ? 'pnpm dlx' : /[\\/]\.pnpm[\\/]/.test(root) ? 'pnpm add -g' : 'npm install -g'} atlas-ai-command@${v.includes('-beta.') ? 'next' : 'latest'}`;

/** One word for a shell, for a line the owner copies. */
export const shellWord = (s: string) => /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;

export type UpdatesOpts = {
  /** Only a desktop app that started this core can start it again. */
  desktop?: ToDesktop;
  kind?: Kind; version?: string; api?: string; page?: string; appImage?: string;      // tests
  run?: (cmd: string, args: string[]) => Promise<{ code: number; out: string }>;       // tests
  free?: (dir: string) => { disk: string; bytes: number };                             // tests
};

const runIt = (cmd: string, args: string[]) => new Promise<{ code: number; out: string }>(done => {
  // In a group of its own: closing Atlas in the middle must not stop the system's installer halfway.
  const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined } });
  let out = ''; const add = (d: Buffer) => { out = (out + d).slice(-4000); };
  c.stdout.on('data', add); c.stderr.on('data', add);
  c.on('error', () => done({ code: 127, out })); c.on('close', code => done({ code: code ?? 1, out }));
});

export class Updates {
  readonly kind: Kind;
  found: Release | null = null;
  private o: UpdatesOpts; private mine: string; private dir: string; private tell: () => void; private daily: () => boolean;
  private doing: string | null = null; private percent: number | null = null; private problem: string | null = null; private line: string | null = null;
  private lookedAt: number | null = null; private busy = false; private stopper: AbortController | null = null; private timers: NodeJS.Timeout[] = [];
  constructor(dataDir: string, daily: () => boolean, tell: () => void = () => {}, o: UpdatesOpts = {}) {
    this.o = o; this.mine = o.version ?? APP_VERSION; this.dir = path.join(dataDir, 'updates'); this.daily = daily; this.tell = tell;
    this.kind = o.kind ?? kindOf({ desktop: !!o.desktop });
    this.tidy();
  }
  /** Looks a minute after the start and then once a day, each time only if the owner wants that. */
  start() {
    const go = () => { if (this.daily() && !this.busy && !this.isReady()) this.look().catch(() => { /* no internet: another time */ }); };
    this.timers = [setTimeout(go, 60_000), setInterval(go, DAY)]; for (const t of this.timers) t.unref();
  }
  stop() { for (const t of this.timers) { clearTimeout(t); clearInterval(t); } this.stopper?.abort(); }

  private target() { return this.found?.file ? path.join(this.dir, this.found.file.name) : null; }
  private isReady() { const t = this.target(); try { return !!t && fs.statSync(t).size === this.found!.file!.bytes; } catch { return false; } }
  view(): UpdatesView {
    const f = this.found, ready = this.isReady();
    return { version: this.mine, kind: this.kind, found: f?.version ?? null, megabytes: Math.round((f?.file?.bytes ?? 0) / 1e6), page: f?.page ?? this.o.page ?? PAGE, ready,
      doing: this.doing, percent: this.percent, problem: this.problem, line: this.kind === 'npm' ? f && npmLine(f.version) : ready ? this.line ?? (this.kind === 'server' ? this.byHand() : null) : null, lookedAt: this.lookedAt };
  }
  private byHand() { return `sudo apt install ${shellWord(this.target()!)}`; }
  private say(words: string | null, percent: number | null = null) { if (this.doing === words && this.percent === percent) return; this.doing = words; this.percent = percent; this.tell(); }
  /** One thing at a time. What goes wrong is kept for the screens, in plain words. */
  private async one<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Atlas is busy with this already.');
    this.busy = true; this.problem = null; this.line = null;
    try { return await fn(); }
    catch (e) { this.problem = (e as Error).name === 'AbortError' ? 'The download was stopped. It carries on where it was when you press Download again.' : (e as Error).message; throw new Error(this.problem); }
    finally { this.busy = false; this.stopper = null; this.doing = null; this.percent = null; this.tell(); }
  }
  /** Files of versions that are here already, or that were left behind. */
  private tidy() {
    let names: string[] = []; try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const n of names) { const v = /^Atlas(?:-Setup)?-(\d+\.\d+\.\d+(?:-beta\.\d+)?)[-.]/.exec(n)?.[1]; if (!v || !newer(v, this.mine) || (this.found && v !== this.found.version)) fs.rmSync(path.join(this.dir, n), { recursive: true, force: true }); }
  }

  look(): Promise<void> {
    return this.one(async () => {
      this.say('Looking');
      const url = this.o.api ?? `https://api.github.com/repos/${REPO}/releases?per_page=30`;
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'atlas-ai-command' } })
        .catch(() => { throw new Error('GitHub could not be reached. Is this computer connected to the internet?'); });
      if (res.status === 403 || res.status === 429) throw new Error('GitHub has had too many questions from this network. Try again in an hour.');
      if (!res.ok) throw new Error(`GitHub could not say which versions there are (it answered ${res.status}). Try again later.`);
      const list = await res.json().catch(() => null);
      this.found = pick(list, this.mine, this.kind, this.o.page); this.lookedAt = Date.now();
      this.tidy();
    });
  }

  /** Is there room for the download, and for what installing needs besides? */
  private room(have: number) {
    const size = this.found!.file!.bytes, free = this.o.free ?? ((dir: string) => forMoment(dir, () => { const s = fs.statfsSync(dir); return { disk: String(fs.statSync(dir).dev), bytes: s.bavail * s.bsize }; }, false));
    // The package is copied once more to a place only the system can change, and unpacks to almost twice its size.
    const needs: [string, number][] = [[this.dir, size - have], ...(this.kind === 'deb' || this.kind === 'server' ? [['/var/tmp', this.kind === 'deb' ? size : 0], ['/opt', size * 1.8]] as [string, number][]
      : this.kind === 'appimage' ? [[path.dirname(this.image()), size]] as [string, number][] : [[path.dirname(PROGRAM_DIR), size * 2.5]] as [string, number][])];
    const disks = new Map<string, { free: number; need: number }>();
    for (const [dir, need] of needs) { let f; try { f = free(dir); } catch { continue; } const d = disks.get(f.disk) ?? { free: f.bytes, need: 0 }; d.need += need; disks.set(f.disk, d); }
    for (const d of disks.values()) if (d.need > d.free) throw new Error(`There is not enough room on the disk: the update needs ${(d.need / 1e9).toFixed(1)} GB and ${(d.free / 1e9).toFixed(1)} GB is free.`);
  }
  private image() { return this.o.appImage ?? process.env.APPIMAGE ?? ''; }

  download(): Promise<void> {
    return this.one(async () => {
      const f = this.found?.file, to = this.target();
      if (!f || !to) throw new Error('There is nothing to download for this computer.');
      if (this.isReady()) return;
      const part = to + '.part', signal = (this.stopper = new AbortController()).signal;
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const size = () => { try { return fs.statSync(part).size; } catch { return 0; } };
      if (size() > f.bytes) fs.rmSync(part);
      this.room(size());
      this.say('Downloading', Math.floor(size() / f.bytes * 100));
      // A connection that breaks off is taken up again where it was. It counts as stuck when nothing arrives for a minute.
      for (let failed = 0; size() < f.bytes;) {
        const before = size();
        try { await this.fetchFrom(f, part, before, signal); }
        catch (e) {
          if (signal.aborted) throw signal.reason;
          if ((e as any).final) throw e;
          failed = size() > before ? 1 : failed + 1;
          if (failed >= 4) throw new Error('The download broke off. Press Download to carry on where it was.');
          await new Promise(r => setTimeout(r, this.o.api ? 5 : 2000 * failed));
          if (signal.aborted) throw signal.reason;
        }
      }
      this.say('Checking the download');
      if (await sha256File(part) !== f.sha256) { fs.rmSync(part, { force: true }); throw new Error('The download is not the same as the file on the releases page, so it was deleted. Try again.'); }
      fs.renameSync(part, to);
    });
  }
  private async fetchFrom(f: NonNullable<Release['file']>, part: string, have: number, signal: AbortSignal) {
    const final = (m: string) => Object.assign(new Error(m), { final: true });
    const stuck = new AbortController(); let timer = setTimeout(() => stuck.abort(), 60_000);
    try {
      const res = await fetch(f.url, { headers: { 'User-Agent': 'atlas-ai-command', ...(have ? { Range: `bytes=${have}-` } : {}) }, signal: AbortSignal.any([signal, stuck.signal]) });
      if (!res.ok || !res.body) { if (res.status === 416) fs.rmSync(part, { force: true }); throw res.status < 500 && res.status !== 416 && res.status !== 429 ? final(`The new version could not be downloaded (GitHub answered ${res.status}).`) : new Error(String(res.status)); }
      let got = res.status === 206 ? have : 0;
      const count = async function* (this: Updates, src: AsyncIterable<Buffer>) {
        for await (const c of src) {
          clearTimeout(timer); timer = setTimeout(() => stuck.abort(), 60_000);
          got += c.length; if (got > f.bytes) { fs.rmSync(part, { force: true }); throw final('The download is larger than it should be, so it was refused.'); }
          this.say('Downloading', Math.floor(got / f.bytes * 100)); yield c;
        }
      }.bind(this);
      await pipeline(Readable.fromWeb(res.body as any), count, fs.createWriteStream(part, { flags: res.status === 206 ? 'a' : 'w', mode: 0o600 }), { signal });
      if (got < f.bytes) throw new Error('short');
    } finally { clearTimeout(timer); }
  }
  cancel() { this.stopper?.abort(); }

  /** Puts the downloaded version in place and starts Atlas again. Running work keeps its place, as when Atlas is closed. */
  install(): Promise<void> {
    return this.one(async () => {
      const f = this.found?.file, file = this.target(), desktop = this.o.desktop;
      if (!f || !file || !this.isReady()) throw new Error('Download the new version first.');
      if (!desktop || !['deb', 'appimage', 'setup'].includes(this.kind)) throw new Error('This copy of Atlas cannot install it by itself.');
      const bad = () => { fs.rmSync(file, { force: true }); return new Error('The downloaded file has changed since it was checked, so it was deleted. Download it again.'); };
      if (this.kind === 'deb') {
        this.say('Installing. Your computer may ask for your password');
        const r = await (this.o.run ?? runIt)('pkexec', [DEB_SCRIPT, this.found!.version, file, f.sha256]);
        if (r.code === 40) throw bad();
        if (r.code !== 0) {
          this.line = this.byHand();
          const last = r.out.trim().split('\n').filter(l => /^E: |error/i.test(l)).at(-1)?.slice(0, 200);
          throw new Error(r.code === 126 ? 'Nothing was installed, because the password was not given.' : r.code === 127 ? 'This computer did not show a password window, so Atlas could not install it.' : `The system did not install it.${last ? ` It said: ${last}` : ''}`);
        }
        fs.rmSync(file, { force: true });
        desktop({ do: 'restart' });
      } else if (this.kind === 'appimage') {
        this.say('Installing');
        const at = this.image(), fresh = `${at}.new`;
        try {
          fs.copyFileSync(file, fresh); fs.chmodSync(fresh, 0o755);
          if (await sha256File(fresh) !== f.sha256) throw bad();
          fs.renameSync(fresh, at);
        } catch (e) {
          fs.rmSync(fresh, { force: true });
          throw ['EACCES', 'EPERM', 'EROFS'].includes((e as any).code) ? new Error(`Atlas may not change the folder ${path.dirname(at)}. Move the AppImage to a folder of your own, start it there and try again.`) : e;
        }
        fs.rmSync(file, { force: true });
        desktop({ do: 'restart' });
      } else {
        this.say('Checking the download');
        if (await sha256File(file) !== f.sha256) throw bad();
        desktop({ do: 'setup', file });
      }
    });
  }
}
