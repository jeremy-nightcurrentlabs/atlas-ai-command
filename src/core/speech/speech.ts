// Speech to text that belongs to Atlas: no model to choose, nothing on the graphics card, nothing sent anywhere.
//
// The program that does it comes with Atlas (engines/manifest.ts, "speech"). The model is downloaded once, after the owner asks for it: with it inside,
// the download of Atlas for Windows would be larger than GitHub allows for one file.
// The model works in a program of its own (worker.ts), which is started when somebody talks and ended a few minutes later.
//
// The voice that answers (talker.ts) is got, kept, started and ended in the same way, so all of that stands in one class here, Helper.
import { fork, type ChildProcess } from '../programs.ts';
import fs from '../rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { installBuild, installedExe, sha256File } from '../engines/fetch.ts';
import { findBuild, type EngineBuild } from '../engines/manifest.ts';
import { log } from '../log.ts';
import type { Paths } from '../paths.ts';

export type SpeechModel = { id: string; name: string; licence: string; url: string; bytes: number; sha256: string; files: Record<string, { bytes: number; sha256: string }> };
/** NVIDIA's Parakeet TDT 0.6B v3 in the form of the sherpa-onnx project. 25 languages of Europe, which it tells apart itself. Fingerprints taken on 2026-12-31. */
export const MODEL: SpeechModel = {
  id: 'parakeet-tdt-0.6b-v3-int8', name: 'Parakeet 0.6B v3', licence: 'CC BY 4.0, by NVIDIA',
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2',
  bytes: 488_140_948, sha256: '45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d',
  files: {
    'encoder.int8.onnx': { bytes: 42_455_691, sha256: 'd3b34b1c10a55f1346d8d7d9ab20e162ecda65dc128c3eb46cc80580d5e126ec' },
    'encoder.int8.weights': { bytes: 610_897_920, sha256: '20ae5418d9d0a91e0ebe711d1c308dc01b63995aa7e46da42ab2b4e53106e98f' },
    'decoder.int8.onnx': { bytes: 11_845_274, sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5' },
    'joiner.int8.onnx': { bytes: 6_355_277, sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98' },
    'tokens.txt': { bytes: 93_939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
    'ort.config': { bytes: 43, sha256: '50e7833bd35c72db4196a611dfa432ad0446a7c2fa06dbaa93b6d4ae2c864b14' },
  },
};
const GONE = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
/** Windows does not move a folder while something looks into it, such as a virus scanner. That passes. */
async function moved(from: string, to: string) {
  for (let n = 0; ; n++) try { fs.renameSync(from, to); return; } catch (e) { if (n >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as any).code)) throw e; await new Promise(r => { setTimeout(r, 500); }); }
}
/** For Atlas itself: people are told in other words. */
export const ENDED = 'the program ended';
/** Written with ./ because the package for npm holds worker.js instead (tools/installer/npm-pack.ts). */
// eslint-disable-next-line unicorn/relative-url-style
const WORKER = fileURLToPath(new URL('./worker.ts', import.meta.url));

/** Both models use the same engine. When both are got at once, only one of them fetches it. */
let engineLine: Promise<unknown> = Promise.resolve();
async function engineHere(paths: Paths, build: EngineBuild, signal: AbortSignal) {
  const mine = engineLine.then(async () => { signal.throwIfAborted(); if (!installedExe(paths, build)) await installBuild(paths, build, x => { log('engines', x); }, undefined, signal); });
  engineLine = mine.catch(() => { /* told to the one who asked */ }); await mine;
}

export type SpeechView = { possible: boolean; installed: boolean; loaded: boolean; name: string; licence: string; bytes: number; doing: '' | 'download' | 'check' | 'unpack'; percent: number | null; problem: string };
export type SpeechOpts = { paths: Paths; tell?: () => void; may: () => boolean; open: () => boolean; model?: SpeechModel; build?: EngineBuild | null; worker?: string; idleMs?: number; free?: () => number };

/** What differs between the two: the folder, what it needs, and the words for people. */
export type HelperKind = {
  folder: string; talks: boolean; threads: number;
  /** Ordinary memory it takes while it is loaded, measured, and a little more. */
  need: number;
  ready: string; none: string; refused: (code: number) => string; full: (need: string, free: string) => string;
};

export class Helper {
  protected o: SpeechOpts; private kind: HelperKind; private model: SpeechModel; private build: EngineBuild | undefined; private leaving = false;
  private doing: SpeechView['doing'] = ''; private percent: number | null = null; private problem = '';
  private now: Promise<void> | null = null; private halt: AbortController | null = null;
  private child: ChildProcess | null = null; private ready: Promise<ChildProcess> | null = null; private used = 0; private working = 0; private n = 0; private closed = false;
  private clock: NodeJS.Timeout | null = null;
  constructor(o: SpeechOpts, kind: HelperKind, model: SpeechModel) { this.o = o; this.kind = kind; this.model = o.model ?? model; this.build = o.build === null ? undefined : o.build ?? findBuild('speech', 'cpu'); this.tidy(); }
  /** What an earlier version of Atlas got here and this one does not use, such as another voice, would only take room. */
  private tidy() {
    const mine = [this.model.id, this.model.id + '.part'];
    try { for (const f of fs.readdirSync(this.root)) if (!mine.includes(f)) { fs.rmSync(path.join(this.root, f), GONE); log('voice', `${f} of an earlier version is not used any more and was deleted`); } } catch { /* there is nothing yet, or it goes the next time */ }
  }

  private get root() { return path.join(this.o.paths.root, this.kind.folder); }
  private get dir() { return path.join(this.root, this.model.id); }
  installed(): boolean {
    if (!this.build || !fs.existsSync(path.join(this.dir, '.installed')) || !installedExe(this.o.paths, this.build)) return false;
    return Object.entries(this.model.files).every(([f, x]) => { try { return fs.statSync(path.join(this.dir, f)).size === x.bytes; } catch { return false; } });
  }
  view(): SpeechView { return { possible: !!this.build, installed: this.installed(), loaded: !!this.child, name: this.model.name, licence: this.model.licence, bytes: this.model.bytes, doing: this.doing, percent: this.percent, problem: this.problem }; }

  // ---------- getting it

  private show(doing: SpeechView['doing'], percent: number | null = null) { if (this.doing === doing && this.percent === percent) return; this.doing = doing; this.percent = percent; this.o.tell?.(); }
  /** Downloads, checks and unpacks it. A second call while it runs waits for the first. */
  install(): Promise<void> {
    if (this.now) return this.now;
    if (this.installed()) return Promise.resolve();
    if (!this.build) return Promise.reject(new Error(this.kind.none));
    if (!this.o.may()) return Promise.reject(new Error('Downloads are turned off. You can turn them on in the settings.'));
    this.problem = ''; const stop = this.halt = new AbortController();
    this.now = this.get(this.build, stop.signal).then(() => { log('voice', this.kind.ready); }, e => { this.problem = stop.signal.aborted ? 'The download was stopped. It carries on where it was when you press Download again.' : (e as Error).message === ENDED ? 'Unpacking went wrong. Press Download to try again.' : (e as Error).message; throw new Error(this.problem); })
      .finally(() => { this.now = null; this.halt = null; this.doing = ''; this.percent = null; this.o.tell?.(); });
    return this.now;
  }
  cancel() { this.halt?.abort(); }
  private async get(build: EngineBuild, signal: AbortSignal) {
    const m = this.model, file = path.join(this.root, m.id + '.part'), fresh = this.dir + '.new', size = () => { try { return fs.statSync(file).size; } catch { return 0; } };
    fs.mkdirSync(this.root, { recursive: true }); fs.rmSync(fresh, { recursive: true, force: true }); if (size() > m.bytes) fs.rmSync(file);
    const s = fs.statfsSync(this.root), free = s.bavail * s.bsize, need = m.bytes - size() + Object.values(m.files).reduce((a, x) => a + x.bytes, 0) + 50e6;
    if (free < need) throw new Error(`There is not enough room on the disk: this needs ${(need / 1e9).toFixed(1)} GB and ${(free / 1e9).toFixed(1)} GB is free.`);
    this.show('download', Math.floor(size() / m.bytes * 100));
    if (!installedExe(this.o.paths, build)) await engineHere(this.o.paths, build, signal);      // it comes with Atlas; a copy of the source code may lack it
    signal.throwIfAborted();
    // A connection that breaks off is taken up again where it was.
    for (let failed = 0; size() < m.bytes;) {
      const before = size();
      try { await this.fetch(file, before, signal); }
      catch (e) {
        if (signal.aborted || (e as any).final) throw e;
        failed = size() > before ? 1 : failed + 1; if (failed >= 4) throw new Error('The download broke off. Press Download to carry on where it was.');
        await new Promise(r => { setTimeout(r, 500 * failed); }); signal.throwIfAborted();
      }
    }
    this.show('check');
    if (await sha256File(file) !== m.sha256) { fs.rmSync(file, { force: true }); throw new Error('The download is not the file it should be, so it was refused and deleted.'); }
    signal.throwIfAborted(); this.show('unpack', 0); fs.mkdirSync(fresh);
    try {
      const w = this.start(), stop = () => { w.kill('SIGKILL'); }; signal.addEventListener('abort', stop, { once: true });
      try { await this.answer(w, { unpack: { archive: file, dest: fresh, want: Object.fromEntries(Object.entries(m.files).map(([f, x]) => [f, x.bytes])) } }, undefined, p => { this.show('unpack', p); }); } finally { signal.removeEventListener('abort', stop); stop(); }
      this.show('check');
      for (const [f, x] of Object.entries(m.files)) if (await sha256File(path.join(fresh, f)) !== x.sha256) throw new Error('Unpacking went wrong. Press Download to try again.');
      signal.throwIfAborted(); await this.end(); fs.rmSync(this.dir, GONE); await moved(fresh, this.dir);
      fs.writeFileSync(path.join(this.dir, '.installed'), JSON.stringify({ sha256: m.sha256, at: new Date().toISOString() })); fs.rmSync(file, { force: true });
    } finally { fs.rmSync(fresh, GONE); }
  }
  private async fetch(file: string, have: number, signal: AbortSignal) {
    const m = this.model, final = (t: string) => Object.assign(new Error(t), { final: true }), stuck = new AbortController(); let timer = setTimeout(() => { stuck.abort(); }, 60_000);
    try {
      const res = await fetch(m.url, { headers: { 'User-Agent': 'atlas-ai-command', ...(have ? { Range: `bytes=${have}-` } : {}) }, signal: AbortSignal.any([signal, stuck.signal]) });
      if (!res.ok || !res.body) { if (res.status === 416) fs.rmSync(file, { force: true }); throw res.status < 500 && res.status !== 416 && res.status !== 429 ? final(this.kind.refused(res.status)) : new Error(String(res.status)); }
      let got = res.status === 206 ? have : 0;
      const count = async function* (this: Helper, src: AsyncIterable<Buffer>) {
        for await (const c of src) { clearTimeout(timer); timer = setTimeout(() => { stuck.abort(); }, 60_000); got += c.length; if (got > m.bytes) { fs.rmSync(file, { force: true }); throw final('The download is larger than it should be, so it was refused.'); } this.show('download', Math.floor(got / m.bytes * 100)); yield c; }
      }.bind(this);
      await pipeline(Readable.fromWeb(res.body as any), count, fs.createWriteStream(file, { flags: res.status === 206 ? 'a' : 'w' }), { signal });
      if (got < m.bytes) throw new Error('short');
    } finally { clearTimeout(timer); }
  }
  async remove() {
    if (this.now) throw new Error('It is being downloaded right now. Stop that first.');
    this.leaving = true;                                                // whoever waits in line must not start it again meanwhile
    try { await this.end(); fs.rmSync(this.root, GONE); } catch { throw new Error('It is in use right now. Try again in a moment.'); } finally { this.leaving = false; }
    this.problem = ''; this.o.tell?.();
  }

  // ---------- using it

  private start(): ChildProcess {
    // It gets nothing of what Atlas knows: only what a system needs to start a program at all.
    const env = { ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
    const c = fork(this.o.worker ?? WORKER, [], { execPath: process.execPath, execArgv: [], env, cwd: path.dirname(process.execPath), serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true } as any);
    c.on('error', () => { /* its end is noticed by whoever waits for an answer */ }); return c;
  }
  /** One question and its answer. id: which answer is meant. */
  protected answer(c: ChildProcess, ask: object, id?: number, far?: (percent: number) => void): Promise<any> {
    return new Promise((ok, bad) => {
      const end = (f: () => void) => { c.off('message', heard); c.off('exit', gone); c.off('error', gone); f(); };
      const heard = (m: any) => { if (m?.percent !== undefined) { far?.(m.percent); return; } if (m?.id !== id) return; end(() => { if (m.bad === undefined) ok(m); else bad(new Error(String(m.bad))); }); };
      const gone = () => { end(() => { bad(new Error(ENDED)); }); };
      c.on('message', heard); c.on('exit', gone); c.on('error', gone); if (c.connected) c.send(ask, e => { if (e) gone(); }); else gone();
    });
  }
  /** Loads the model, so that the words come quicker. */
  warm(): Promise<ChildProcess> {
    if (this.closed) return Promise.reject(new Error('Atlas is closing.'));
    if (this.leaving || !this.installed()) return Promise.reject(new Error('It is not here.')); if (!this.o.open()) return Promise.reject(new Error('Atlas is on hold.'));
    this.used = Date.now(); if (this.ready) return this.ready;
    // A Mac counts only what is wholly unused, which is little on a healthy one. It is not asked.
    const free = (this.o.free ?? (() => (process.platform === 'darwin' ? Infinity : os.freemem())))(); if (free < this.kind.need) return Promise.reject(Object.assign(new Error(this.kind.full((this.kind.need / 1e9).toFixed(1), (free / 1e9).toFixed(1))), { plain: true }));
    const c = this.child = this.start(), engine = installedExe(this.o.paths, this.build!)!;
    c.once('exit', () => { if (this.child === c) this.forget(); });
    this.clock ??= setInterval(() => { if (!this.o.open() || (!this.working && Date.now() - this.used > (this.o.idleMs ?? 5 * 60_000))) this.drop(); }, 1000).unref();
    const mine: Promise<ChildProcess> = this.answer(c, { load: { engine, dir: this.dir, threads: this.kind.threads, talks: this.kind.talks } }).then(() => c, e => { c.kill('SIGKILL'); if (this.child === c) this.forget(); throw e; });
    this.ready = mine; return mine;
  }
  private forget() { this.child = null; this.ready = null; if (this.clock) clearInterval(this.clock); this.clock = null; }
  /** Ends the program. Whoever waits for words is told. */
  drop() { const c = this.child; this.forget(); c?.kill('SIGKILL'); }
  /** The same, and waits until it has let go of its files. */
  private async end() { const c = this.child, over = c && c.exitCode === null && c.signalCode === null ? new Promise(r => { c.once('exit', r); setTimeout(r, 5000).unref(); }) : null; this.drop(); await over; }
  stop() { this.closed = true; this.cancel(); this.drop(); }
  /** One piece of work for the loaded model. It is finished also when nobody waits for it any more: that is quicker than loading the model again. */
  protected async work(ask: object, signal: AbortSignal): Promise<any> {
    signal.throwIfAborted(); this.working++;
    try {
      // Whoever leaves while it loads does not wait for that. It may finish, for the next time.
      const c = await Promise.race([this.warm(), new Promise<never>((_, bad) => { signal.addEventListener('abort', () => { bad(signal.reason); }, { once: true }); })]); signal.throwIfAborted();
      const id = ++this.n; return await this.answer(c, { id, ...ask }, id);
    } finally { this.working--; this.used = Date.now(); }
  }
}

/** Listening: what was said, in words. */
export class Speech extends Helper {
  constructor(o: SpeechOpts) {
    super(o, {
      folder: 'speech', talks: false, threads: Math.max(1, Math.min(6, os.availableParallelism() >> 1)), need: 1.3e9, ready: 'speech to text is in place', none: 'There is no speech to text for this kind of PC.',
      refused: code => `Speech to text could not be downloaded (GitHub answered ${code}).`, full: (need, free) => `Writing down speech needs ${need} GB of ordinary memory, and ${free} GB is free. Close a program, or let a model rest, and try again.`,
    }, MODEL);
  }
  /** The sound is a WAV file that was checked before. Whoever goes on talking after a pause leaves often, so that does not end the program. */
  async write(sound: Buffer, signal: AbortSignal): Promise<string> { return String((await this.work({ sound }, signal)).text ?? ''); }
}
