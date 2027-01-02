// A separate Chromium for the browser tests of the owner's projects (Playwright, Puppeteer and the like).
//
// Atlas itself does not need it: pages and sites are tried in the browser that is already inside its window. But a
// project's own tests start a browser of their own. It is downloaded only after the owner says yes: Google's
// "Chrome for Testing" build without windows, one exact version, checked against the fingerprint below.
//
// It lies beside Atlas's data folder and not in it, because commands that run with reduced rights cannot see into that.
import fs from './rooms/fs.ts';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { findFile, sha256File, unpack } from './engines/fetch.ts';

export const CHROMIUM = '161.0.8219.4';
type Build = { name: string; sha256: string; bytes: number; url?: string };
// Fingerprints taken on 2026-12-24 from https://storage.googleapis.com/chrome-for-testing-public/, the store Google publishes these builds in.
export const BUILDS: Record<string, Build> = {
  'win32-x64': { name: 'win64', sha256: '2a8b03eba5c794105abffad9547d80c92264b30057a6191925bfe45e582234f3', bytes: 145_688_335 },
  'linux-x64': { name: 'linux64', sha256: '5a72bbd73f9031eaca95a604d8e0c2a88286bf35109f2036928ca28c0152a430', bytes: 138_014_538 },
  'darwin-arm64': { name: 'mac-arm64', sha256: 'e83e1a940a6cda44cdc72a07c85da0452997723018761cf560de28cb7d3535c7', bytes: 107_967_426 },
  'darwin-x64': { name: 'mac-x64', sha256: '92462e2436870bcefffb92ddcfc02d3f6132cd121761d48aa97819ba984b321a', bytes: 115_141_120 },
};
const urlOf = (b: Build) => b.url ?? `https://storage.googleapis.com/chrome-for-testing-public/${CHROMIUM}/${b.name}/chrome-headless-shell-${b.name}.zip`;

export type ChromiumView = { version: string; possible: boolean; installed: boolean; megabytes: number; folder: string; doing: string | null; percent: number | null; problem: string | null };

export class Chromium {
  private build: Build | undefined;
  private root: string;
  private doing: string | null = null;
  private percent: number | null = null;
  private problem: string | null = null;
  private now: Promise<void> | null = null;
  private stop: AbortController | null = null;
  private tell: () => void;
  constructor(dataDir: string, tell: () => void = () => {}, build = BUILDS[`${process.platform}-${process.arch}`]) {
    this.root = path.join(path.dirname(dataDir), `${path.basename(dataDir)} browser`); this.tell = tell; this.build = build;
  }
  private get dir() { return path.join(this.root, CHROMIUM); }
  private get mark() { return path.join(this.dir, '.installed'); }
  /** The program, when it is installed. */
  exe(): string | null {
    if (!this.build || !fs.existsSync(this.mark)) return null;
    return findFile(this.dir, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
  }
  /** For commands: where it is, and the settings by which test programs find it. */
  forCommands(): { dir: string; env: Record<string, string> } | null {
    const exe = this.exe();
    return exe ? { dir: this.dir, env: { CHROME_PATH: exe, CHROME_BIN: exe, PUPPETEER_EXECUTABLE_PATH: exe, PUPPETEER_SKIP_DOWNLOAD: 'true' } } : null;
  }
  view(): ChromiumView {
    return { version: CHROMIUM, possible: !!this.build, installed: !!this.exe(), megabytes: Math.round((this.build?.bytes ?? 0) / 1e6), folder: this.dir, doing: this.doing, percent: this.percent, problem: this.problem };
  }
  /** Downloads, checks and unpacks it. A second call while it runs waits for the first. */
  install(): Promise<void> {
    if (this.exe()) return Promise.resolve();
    if (!this.build) return Promise.reject(new Error('There is no Chromium for this kind of PC.'));
    return this.now ??= this.work(this.build).then(() => { this.problem = null; }, e => { this.problem = (e as Error).name === 'AbortError' ? 'The download was stopped.' : (e as Error).message; throw new Error(this.problem); })
      .finally(() => { this.now = null; this.stop = null; this.doing = null; this.percent = null; this.tell(); });
  }
  cancel() { this.stop?.abort(); }
  private say(words: string, percent: number | null = null) { if (this.doing === words && this.percent === percent) return; this.doing = words; this.percent = percent; this.tell(); }
  private async work(b: Build) {
    this.problem = null; this.stop = new AbortController(); const signal = this.stop.signal;
    const zip = path.join(this.root, 'download.zip'), fresh = `${this.dir}.new`;
    try {
      this.say('Downloading', 0);
      fs.mkdirSync(this.root, { recursive: true }); fs.rmSync(fresh, { recursive: true, force: true });
      const res = await fetch(urlOf(b), { headers: { 'User-Agent': 'atlas-ai-command' }, signal }).catch(e => { throw signal.aborted ? e : new Error('Chromium could not be downloaded. Is this PC connected to the internet?'); });
      if (!res.ok || !res.body) throw new Error(`Chromium could not be downloaded (the store answered ${res.status}).`);
      let got = 0;
      const count = async function* (this: Chromium, src: AsyncIterable<Buffer>) { for await (const c of src) { got += c.length; if (got > b.bytes) throw new Error('The download is larger than it should be, so it was refused.'); this.say('Downloading', Math.floor(got / b.bytes * 100)); yield c; } }.bind(this);
      await pipeline(Readable.fromWeb(res.body as any), count, fs.createWriteStream(zip), { signal });
      this.say('Checking the download');
      if (await sha256File(zip) !== b.sha256) throw new Error('The download is not the file it should be, so it was refused and deleted.');
      this.say('Unpacking');
      await unpack(zip, fresh);
      const exe = findFile(fresh, process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
      if (!exe) throw new Error('The browser was not in the download.');
      if (process.platform !== 'win32') fs.chmodSync(exe, 0o755);
      if (signal.aborted) throw signal.reason;
      fs.rmSync(this.dir, { recursive: true, force: true }); fs.renameSync(fresh, this.dir);
      fs.writeFileSync(this.mark, JSON.stringify({ version: CHROMIUM, sha256: b.sha256, at: new Date().toISOString() }));
    } finally { fs.rmSync(zip, { force: true }); fs.rmSync(fresh, { recursive: true, force: true }); }
  }
  remove() {
    if (this.now) throw new Error('It is being installed right now. Stop that first.');
    try { fs.rmSync(this.root, { recursive: true, force: true }); } catch { throw new Error('It is in use right now. Try again when no test is running.'); }
    this.problem = null; this.tell();
  }
}
