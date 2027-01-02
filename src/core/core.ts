// Puts the parts together. Used by the real program (main.ts) and by the tests.
import { access } from './access.ts';
import fs from './rooms/fs.ts';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { commitFreeMb } from './commit.ts';
import { fileURLToPath } from 'node:url';
import { execFileSync } from './programs.ts';
import { makePaths, writeFileAtomic, type Paths } from './paths.ts';
import { newEngineKey } from './engines/key.ts';
import { Store } from './store.ts';
import { SystemGpu, type Gpu } from './gpu.ts';
import { logTail, ProcessSupervisor, stopWords, type Supervisor } from './engines/supervisor.ts';
import { cardEnv } from './engines/devices.ts';
import { CardWatch } from './engines/watch.ts';
import { backendOrder, findBuild, LLAMA_BUILD, SD_BUILD, type Backend, type EngineName } from './engines/manifest.ts';
import { bundledEnginesDir, installBuild, installedExe } from './engines/fetch.ts';
import { BrainRegistry } from './brains/registry.ts';
import { Governor, type GovernorOpts } from './governor.ts';
import { Jobs } from './jobs.ts';
import { OwnerSwitch } from './switch.ts';
import { aiLog, log, openLog, closeLog } from './log.ts';
import { startApi, type Api } from './api.ts';
import { Safety } from './safety.ts';
import { Catalog } from './catalog.ts';
import { Workspaces } from './workspace.ts';
import { Connectors, type ConnectorEntry } from './connectors.ts';
import { People } from './people.ts';
import { Tools } from './tools/registry.ts';
import { Guards } from './guards.ts';
import { Content } from './content.ts';
import { ownSignIn, refusalsRemoved, runsOnInternet } from './brains/types.ts';
import { OnlineKeys, setOnlineKeys } from './brains/online-shared.ts';
import { Handed } from './handed.ts';
import { Answers } from './answers.ts';
import { asked } from './parts/first-look.ts';
import { briefOf } from './brief.ts';
import type { TuningDeps } from './parts/tuning.ts';
import { Heat, type CpuReader } from './heat.ts';
import { Door } from './door.ts';
import { Pool } from './pool.ts';
import { Linking } from './link.ts';
import { Mesh } from './mesh/mesh.ts';
import type { Timing } from './mesh/pulse.ts';
import { canBox, lendBox } from './split-box.ts';
import { deviceName, LOAN, lendProgram, Split, type LendProgram, type SplitTiming } from './split.ts';
import { Asks, type AskTiming } from './asks.ts';
import type { Part } from './parts.ts';
import type { Local } from './phone-desk/desk.ts';
import type { UpdatesOpts } from './updates.ts';
import { inServiceMode, shareWithOwners } from './startup.ts';
import { haltWords } from './project-pictures.ts';

export { APP_NAME, APP_VERSION } from './app.ts';
import { APP_NAME, APP_VERSION, buildId } from './app.ts';

export type CoreOpts = {
  dataDir: string;
  port?: number;                 // 0 = any free port
  gpu?: Gpu; supervisor?: Supervisor;
  governor?: Partial<GovernorOpts>;
  quiet?: boolean;
  hf?: string;
  /** For tests: the network addresses the door may choose from. */
  doorNets?: () => import('./door.ts').NetAddress[];
  connectorPrograms?: Record<string, { cmd: string; args: string[] }>;   // tests: stand-ins for connector programs
  connectorSeed?: ConnectorEntry[];
  signInPort?: number;           // tests: the port a browser comes back to after signing in to a connector
  askTimeoutMs?: number;         // tests: how long a tool waits for the owner's approval                   // tests: a stand-in for the model site
  serveApi?: boolean;
  tuning?: TuningDeps;                         // tests only: see parts/tuning.ts
  updates?: UpdatesOpts;         // how the desktop app is told to start Atlas again; tests: a stand-in for GitHub
  cpuTemp?: CpuReader; heatEveryMs?: number;      // tests: a pretend processor, and shorter waits between looks
  splitTiming?: Partial<SplitTiming>; lendProgram?: LendProgram;      // tests: shorter waits, and a stand-in for the program that lends a card
  meshTiming?: Partial<Timing>; askTiming?: Partial<AskTiming>;  // tests: shorter waits between PCs
};

export type Core = {
  rigName: string; paths: Paths; store: Store; gpu: Gpu; brains: BrainRegistry; governor: Governor; jobs: Jobs; ownerSwitch: OwnerSwitch;
  api: Api | null; token: string; url: string; safety: Safety; catalog: Catalog; workspaces: Workspaces; connectors: Connectors; people: People; tools: Tools; guards: Guards; content: Content; handed: Handed; answers: Answers; door: Door; pool: Pool; linking: Linking; mesh: Mesh; split: Split; asks: Asks; heat: Heat;
  /** What each part of the core offers the others (for example parts.reminders), filled in as parts are installed. */
  parts: Record<string, any>; installed: Part[];
  /** The answers of this PC's own screens, for the owner's phone (phone-desk/desk.ts). There once the screens are. */
  local?: Local;
  updatesOpts?: UpdatesOpts; tuningOpts?: TuningDeps;
  engineInfo(): Promise<any>; enginePids(): Set<number>;
  stop(): Promise<void>;
};

/**
 * Windows: a data folder outside the user's own profile (as when run from the project folder) can
 * be read by other accounts on the PC. Limit it to this user, the system and administrators.
 */
function lockDownFolder(dir: string) {
  if (process.platform !== 'win32' || process.env.ATLAS_SKIP_ACL === '1') return;
  // A background service's folder was locked down when the service was set up (tools/service.ts), for its own account.
  if (inServiceMode()) return;
  const mark = path.join(dir, '.private');
  // Done at every start, so permissions that were loosened later are put right again.
  try {
    const me = `${process.env.USERDOMAIN ?? os.hostname()}\\${os.userInfo().username}`;
    execFileSync('icacls', [dir, '/inheritance:r', '/grant:r', `${me}:(OI)(CI)F`, '/grant:r', '*S-1-5-18:(OI)(CI)F', '/grant:r', '*S-1-5-32-544:(OI)(CI)F'], { windowsHide: true, stdio: 'ignore' });
    fs.writeFileSync(mark, new Date().toISOString());
  } catch (e) { log('core', 'could not make the data folder private: ' + (e as Error).message); }
}
/** Linux and macOS: the data folder is for this user alone. A background service lets its owners group pass through, to the two files it is given. */
function ownerOnly(dir: string) { if (process.platform !== 'win32') { try { fs.chmodSync(dir, inServiceMode() && process.env.ATLAS_OWNER_GROUP ? 0o710 : 0o700); } catch { /* not ours to change */ } } }

const PROGRAM_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Whoever is sent back to finish something hears again that pictures the person stopped are missing on purpose. */
const stoppedToo = (job: { unmade?: { files: string[] } }, say: string | null): string | null => (say && job.unmade ? `${say}\n\n${haltWords(job.unmade.files)}` : say);
const inUse = new Set<string>();   // data folders in use by a core in this same process

function pidAlive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }

export async function startCore(o: CoreOpts): Promise<Core> {
  const paths = makePaths(o.dataDir);

  // Only one core may use a data folder at a time.
  if (inUse.has(paths.root)) throw Object.assign(new Error(`${APP_NAME} is already running on this data. A second copy cannot use the same data.`), { code: 'ALREADY_RUNNING' });
  if (fs.existsSync(paths.lock)) {
    const pid = Number(fs.readFileSync(paths.lock, 'utf8').trim());
    if (pid && pid !== process.pid && pidAlive(pid)) {
      throw Object.assign(new Error(`${APP_NAME} is already running (process ${pid}). A second copy cannot use the same data.`), { code: 'ALREADY_RUNNING' });
    }
  }
  fs.writeFileSync(paths.lock, String(process.pid));
  inUse.add(paths.root);

  openLog(paths.logs, { echo: !o.quiet });
  lockDownFolder(paths.root);
  ownerOnly(paths.root);
  const store = new Store(paths.db);
  // The card as it is measured, unless the engines turn out not to reach it: see engines/watch.ts.
  const card = o.gpu ?? new SystemGpu();
  const gpu = new CardWatch(card, what => governor.tell(what));
  const own = o.supervisor ? null : new ProcessSupervisor(path.join(paths.root, 'engines-running.json'));
  const supervisor = o.supervisor ?? own!;
  const leftovers = own?.cleanupOrphans() ?? 0;
  if (leftovers) log('core', `${leftovers} engine(s) left running by an earlier crash were stopped`);
  const brains = new BrainRegistry(store);

  // The sign-in key. A missing, empty or damaged file never means "no key needed": a new key is made.
  let token = '';
  try { token = fs.readFileSync(paths.token, 'utf8').trim(); } catch { /* first start */ }
  if (!/^[A-Za-z0-9_-]{32,}$/.test(token)) { token = crypto.randomBytes(24).toString('base64url'); writeFileAtomic(paths.token, token); }
  // A background service: the owner's own window may read the key and the address, and nothing else.
  const share = () => shareWithOwners([paths.token, paths.runtime], process.env, m => log('core', m));
  // Brain requests never go through a proxy named in the environment.
  for (const k of Object.keys(process.env)) if (/^(https?|all)_proxy$/i.test(k) || k === 'NODE_USE_ENV_PROXY') delete process.env[k];
  const keyFile = path.join(paths.root, 'engine-key');
  if (!o.supervisor) newEngineKey(keyFile);

  /** The engine program Atlas would start now, if it is on this computer already. */
  const installedEngine = async (engine: EngineName): Promise<{ backend: Backend; exe: string } | null> => {
    const reading = await gpu.measure();
    const forced = store.getSetting<Backend | 'auto'>(`engine.${engine}.backend`, 'auto');
    for (const b of forced !== 'auto' ? [forced] : backendOrder(reading.kind, engine)) { const build = findBuild(engine, b); const exe = build && installedExe(paths, build); if (exe) return { backend: b, exe }; }
    return null;
  };
  // A Vulkan engine that finds no card works on the processor without a word. Atlas asks it first, and says what is missing.
  const looked = async (engine: EngineName, backend: Backend, exe: string) => { if (backend === 'vulkan') await gpu.check(engine, exe); return exe; };
  const resolveExe = async (engine: EngineName): Promise<string> => {
    const have = await installedEngine(engine);
    if (have) return looked(engine, have.backend, have.exe);
    const reading = await gpu.measure();
    const forced = store.getSetting<Backend | 'auto'>(`engine.${engine}.backend`, 'auto');
    const order = forced !== 'auto' ? [forced] : backendOrder(reading.kind, engine);
    for (const b of order) {
      const build = findBuild(engine, b);
      if (!build) continue;
      let told = false;
      return looked(engine, b, await installBuild(paths, build, m => {
        log('engines', m);
        if (!told && m.startsWith('downloading')) { told = true; governor.tell(`Downloading the ${engine === 'llama' ? 'text' : 'picture'} engine for this computer. This is done once and can take some minutes.`); }
      }));
    }
    throw new Error(`No ${engine === 'llama' ? 'text' : 'picture'} engine is published for this kind of machine (${process.platform} ${process.arch})`);
  };
  const engineLog = (id: string) => logTail(path.join(paths.logs, `engine-${id}.log`));

  let split: Split | null = null;
  let core!: Core;
  const governor = new Governor({
    gpu, supervisor, env: { resolveExe, cardEnv: async engine => { const have = await installedEngine(engine); return have ? cardEnv(await gpu.measure(), have.exe) : undefined; }, logDir: paths.logs, keyFile: o.supervisor ? undefined : keyFile }, brain: id => id === LOAN ? split?.brain : brains.get(id),
    wide: async b => split?.plan(b) ?? null, borrow: (b, need, here, signal) => split!.borrow(b, need, here, signal),
    remembered: id => id === LOAN ? undefined : store.get<{ vram_mb: number }>('SELECT vram_mb FROM measured WHERE brain_id = ?', id)?.vram_mb,
    remember: (id, mb) => { if (id !== LOAN) store.run('INSERT INTO measured (brain_id, vram_mb, at) VALUES (?,?,?) ON CONFLICT(brain_id) DO UPDATE SET vram_mb = excluded.vram_mb, at = excluded.at', id, mb, Date.now()); },
    commitFreeMb, mayShare: () => store.getSetting<string>('models.runMode', 'gpu') === 'mixed',
    // Some graphics cards stop the engine in the middle of an answer because of one shortcut it takes ("flash attention").
    // When that has happened with a model, the shortcut stays off for it: a little slower, but it finishes.
    // An NVIDIA card says "illegal memory access", any other card "device lost" (see stopWords).
    crashed: id => {
      const b = brains.get(id);
      if (!b?.managed || b.row.kind !== 'builtin-text' || b.row.config.flashAttention) return false;
      if (stopWords(engineLog(id)) !== 'card') return false;
      brains.update(id, { config: { flashAttention: 'off' } }, 'atlas');
      log('core', `${b.row.name} stopped on this graphics card. It is started in a slower, safer way from now on.`);
      return true;
    },
    whyStopped: id => stopWords(engineLog(id)),
    cardLost: id => /ggml_vulkan: device lost/.test(engineLog(id)),
    askOthersToUnload: async busy => {
      let n = 0;
      for (const b of brains.list()) {
        if (b.managed || !b.usesLocalGpu || b.row.config.politeUnload !== true || busy.includes(b.row.id) || !b.politeUnload) continue;
        await b.politeUnload(); n++;
      }
      return n;
    },
    opts: { idleUnloadMs: store.getSetting('governor.idleUnloadMs', 5 * 60_000), marginMb: store.getSetting('governor.marginMb', 350), ...(o.governor ?? {}) },
  });
  const rigName = store.getSetting('rig.name', os.hostname());
  const picturesDir = path.join(paths.spaces, 'dashboard', 'pictures');
  fs.mkdirSync(picturesDir, { recursive: true });

  // Pictures older than the owner's choice (a week unless changed) are deleted at start and every hour.
  const safety = new Safety({ store, paths, brains: () => brains.list(), listening: () => core?.url ?? '', picturesDir, programDir: PROGRAM_DIR, setToken: t => { core.token = t; share(); } });
  const people = new People(store);
  const guards = new Guards(store);
  const content = new Content(store, guards);
  // Judging happens on this PC only: a text brain that is loaded already, or else the smallest. One whose refusals were
  // taken out is a poor judge, so it is used only when there is no other.
  const judge = () => brains.list().filter(b => b.caps.text && !b.pool && (b.managed || b.usesLocalGpu) && !runsOnInternet(b))
    .sort((a, b) => Number(refusalsRemoved(a)) - Number(refusalsRemoved(b)) || Number(!!governor.snapshotLease(b.row.id)) - Number(!!governor.snapshotLease(a.row.id)) || a.needMb() - b.needMb())[0];
  const placeNow = (w: { id: string; name: string; path: string; write: boolean; wide?: boolean }) => ({ id: w.id, name: w.name, path: w.path, write: w.write, ...(w.wide ? { wide: true } : {}) });
  const tools = new Tools({ store, guards, askTimeoutMs: o.askTimeoutMs,
    place: (named, ctx) => placeNow(core.parts.terminal.find(named, ctx)),
    workspace: id => { const w = workspaces.list().find(x => x.id === id); return w ? placeNow(w) : null; },
    rights: (id, ctx) => (core.parts.terminal.allowed(id) ? core.parts.terminal.rights(id, ctx) : 'refused') });
  // What was allowed for this session ends when the owner makes Atlas stricter.
  guards.on('all back', () => tools.endSession(() => true, 'all safeguards were put back'));
  safety.onPin = () => tools.endSession(() => true, 'the PIN was set');
  let mesh: Mesh | null = null;
  const jobs = new Jobs({ late: (job, ctx) => core.parts.plan?.late(job, ctx) ?? '', stale: job => core.parts.plan?.stale(job) ?? false, conduct: async (job, ctx, brain, hear) => await core.parts.conduct?.run(job, ctx, brain, hear) ?? null,
    nudge: async (job, ctx) => stoppedToo(job, core.parts.conduct?.settled(job) ? null : core.parts.emailWords?.nudge(job, ctx) ?? core.parts.helpers?.nudge(job, ctx) ?? await core.parts.checks?.retest(job, ctx) ?? await core.parts.plan?.nudge(job, ctx) ?? await core.parts.blind?.nudge(job, ctx) ?? null), stand: job => { core.parts.solutions?.ends(job, core.parts.checks?.proof(job) ?? null); return [core.parts.checks?.stand(job), core.parts.blind?.stand(job)].filter(Boolean) as string[]; },
    effort: job => ({ words: asked((job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '').words, files: core.parts.codeMap?.size(job.workspaceId!) ?? 0, trouble: core.parts.checks?.trouble(job.helperOf ?? job.id) === true || (job.verdict === 'problems' && (job.checks ?? 0) > 1) }),
    pick: (job, ctx, all, memory, about) => core.parts.small.pick(job, all, memory, about),
    long: (job, room) => core.parts.pages?.long?.(job, room) ?? '',
    brief: async (job, ctx, share, doing) => (core.tools.wouldAsk('list_files', ctx) || core.tools.wouldAsk('read_file', ctx) ? '' : [ctx.small ? core.parts.small.brief(job, share) : briefOf(core.workspaces, job.workspaceId!, share, !core.tools.wouldAsk('keep_plan', ctx) && core.workspaces.get(job.workspaceId!).write), core.parts.knowHow?.told(job.workspaceId!, ctx, share, (job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content) ?? '', (Array.isArray(job.useTools) && !job.useTools.includes('keep_plan') ? '' : core.parts.plan?.begin(job, ctx, share) ?? ''),
      job.after?.length ? core.answers.told(job.after, job.userId, job.workspaceId!, Math.max(600, Math.floor(share * 0.4))) : '',
      await (ctx.small ? core.parts.small.files(job, ctx, share) : core.parts.codeMap?.told(job, ctx, share)) ?? '', core.parts.solutions?.told(job, ctx, share) ?? '',
      await core.parts.firstLook?.look(job, ctx, share, doing) ?? ''].filter(Boolean).join('\n\n')),
    check: (job, ctx) => core.parts.helpers?.check(job, ctx) ?? null, access: (job, ctx, call) => access(core, job, ctx, call), first: (job, ctx, can) => core.parts.home?.first?.(job, ctx, can) ?? null, mesh: () => mesh, store, governor, brain: brains.get, brains: () => brains.list().filter(b => !ownSignIn(b)), picturesDir, rig: rigName, tools, guards, content, judge, person: (userId, brain, step) => people.check(userId, brain, step), away: job => pool.route(job), stayed: id => pool.unsend(id), allow: async (b, userId) => { await safety.allowBrain(b); await safety.allowPerson(userId, b); catalog.allowBrain(b); } });
  const workspaces = new Workspaces({ store, paths, allowRemote: () => safety.gitRemote(), wide: () => guards.lifted('folders') });
  workspaces.onSaved = () => tools.workspacesChanged();
  const connectors = new Connectors({ store, paths, allowed: () => safety.connectors(), programs: o.connectorPrograms, seed: o.connectorSeed, signInPort: o.signInPort,
    workspacePath: id => { try { return workspaces.get(id).path; } catch { return null; } } });
  const catalog: Catalog = new Catalog({ store, paths, gpu, brains, allowed: () => safety.modelDownloads(), hf: o.hf, extraMb: (now?: boolean) => split?.extraMb(now) ?? 0, far: b => !!split?.bigger(b),
    cardMb: () => (governor.lastReading?.exact ? governor.lastReading.totalMb : undefined),
    atlasLoadedMb: () => governor.snapshot().loaded.reduce((n: number, l: any) => n + (l.vramMb ?? l.mb ?? 0), 0) });
  const ownerSwitch = new OwnerSwitch({ store, governor, jobs, brain: brains.get });
  const heat = new Heat({ store, governor, ownerSwitch, cpu: o.cpuTemp, everyMs: o.heatEveryMs });
  // Made before unfinished jobs are put back, so a job that was running on another PC still finds its brain.
  const pool = new Pool({ store, paths, safety, brains, jobs, governor, people });
  mesh = new Mesh({ store, jobs, governor, brains, people, safety, pool, rigName, switchState: () => ownerSwitch.state, mayRun: b => catalog.allowBrain(b), timing: o.meshTiming });
  split = new Split({ store, governor, people, pool, brains: () => brains.list(), logDir: paths.logs, cacheDir: path.join(paths.root, 'split-cache'), switchOpen: () => ownerSwitch.state === 'open', mayShare: () => store.getSetting<string>('models.runMode', 'gpu') === 'mixed',
    program: async () => { if (o.lendProgram || o.supervisor) return o.lendProgram ?? null; await resolveExe('llama'); const have = await installedEngine('llama'); const cache = path.join(paths.root, 'split-cache'), p = lendProgram(have, cache, have ? await cardEnv(await gpu.measure(), have.exe) : undefined); return p && { ...p, box: await lendBox(core.parts.terminal.careful, [bundledEnginesDir(), paths.engines], cache, paths.root) }; },
    device: async () => { const have = o.supervisor ? null : await installedEngine('llama'); return have ? deviceName(have.backend) : undefined; }, boxed: canBox, timing: o.splitTiming });
  people.far = b => !!split!.bigger(b);
  mesh.lent = () => split!.lent();
  pool.speaks = mesh.speaks;
  safety.onForget = () => mesh!.scores.forget();
  governor.start();
  heat.start();
  // Said at the start, and not only when the first model is loaded: a card the engines cannot reach.
  if (!o.supervisor && !o.gpu) for (const engine of ['llama', 'sd'] as EngineName[]) { const have = await installedEngine(engine).catch(() => null); if (have) await looked(engine, have.backend, have.exe); }
  await governor.measure();
  // Each text model gets as much memory as this computer has room for: see parts/tuning.ts.
  // Before unfinished work goes on: some of it may be for a model that needs one of these keys.
  setOnlineKeys(new OnlineKeys({ file: path.join(paths.root, 'online-keys.json'), allowed: () => safety.reach() === 'internet' }));
  const recovered = jobs.recover();
  if (recovered) log('core', `${recovered} unfinished job(s) put back in line`);

  const engineInfo = async () => {
    const reading = await gpu.measure();
    const one = (engine: EngineName, build: string) => ({
      build,
      backends: (['cuda', 'vulkan', 'metal', 'cpu'] as Backend[]).filter(b => findBuild(engine, b)).map(b => ({ backend: b, installed: !!installedExe(paths, findBuild(engine, b)!) })),
      preferred: backendOrder(reading.kind, engine)[0],
    });
    return { text: one('llama', LLAMA_BUILD), picture: one('sd', SD_BUILD) };
  };

  core = { enginePids: () => supervisor.pids?.() ?? new Set(), rigName, paths, store, gpu, brains, governor, jobs, ownerSwitch, api: null, token, url: '', safety, catalog, workspaces, connectors, people, tools, guards, content, handed: new Handed(), answers: new Answers(workspaces, path.join(paths.root, 'answers')), pool, mesh, split, heat, parts: {}, installed: [], updatesOpts: o.updates, tuningOpts: o.tuning, engineInfo, stop: async () => {} } as unknown as Core;
  jobs.on('finished', job => core.answers.ended(job));
  core.door = new Door(core, o.doorNets);
  core.linking = new Linking(core);
  core.asks = new Asks(core, o.askTiming);
  pool.why = link => core.linking.why(link);
  people.liveJobs = id => { let n = 0; for (const j of jobs.live.values()) if (j.userId === id) n++; return n; };
  safety.door = () => core.door.status();
  safety.pool = () => ({ on: pool.on(), names: pool.names() });
  pool.ownLink = () => core.door.status().link;
  pool.isOwn = link => { const u = new URL(link); return Number(u.port) === core.door.port() && core.door.nets().some(a => a.address === u.hostname); };
  safety.chat = () => { try { return String((core.installed.find(p => p.name === 'channels')?.state?.() as any)?.matrix ?? 'off'); } catch { return 'off'; } };

  if (o.serveApi !== false) {
    core.api = await startApi(core, o.port ?? store.getSetting('api.port', 0));
    core.url = core.api.url;
    fs.writeFileSync(paths.runtime, JSON.stringify({ pid: process.pid, port: core.api.port, url: core.url, startedAt: new Date().toISOString() }));
  }
  share();
  await core.door.start();
  mesh.start();
  split.start();
  pool.start();
  catalog.resume();                            // downloads that were cut off when Atlas closed

  let stopped = false;
  core.stop = async () => {
    if (stopped) return;
    stopped = true;
    log('core', 'stopping');
    // Running work keeps its place: it is paused, so the next start can continue it.
    jobs.closing = true;
    heat.stop();
    governor.setOpen(false);                   // nothing new may start while shutting down
    await jobs.pauseRunning().catch(() => {});
    tools.close();
    guards.close();
    core.handed.close();
    core.parts.tuning?.stop();
    mesh!.stop();
    core.linking.stop();
    core.asks.stop();
    split!.stop();
    await core.door.stop().catch(() => {});
    pool.stop();
    for (const p of [...core.installed].reverse()) { try { await p.stop?.(); } catch (e) { log('core', `part ${p.name} did not stop cleanly: ${(e as Error).message}`); } }
    await core.api?.close();
    safety.close();
    await catalog.stopAll();
    await connectors.stopAll();
    workspaces.close();
    brains.close();
    await governor.shutdown();
    if (card instanceof SystemGpu) card.close();
    try { fs.rmSync(paths.runtime, { force: true }); fs.rmSync(paths.lock, { force: true }); } catch { /* best effort */ }
    inUse.delete(paths.root);
    store.close();
    closeLog();
  };
  aiLog('--------', 'ATLAS STARTED', { version: APP_VERSION, build: buildId() || 'not known', switch: ownerSwitch.state, tools: tools.enabled(), runMode: store.getSetting('models.runMode', 'gpu'),
    card: governor.lastReading ? { totalMb: governor.lastReading.totalMb, freeMb: governor.lastReading.freeMb } : 'none', models: brains.list().filter(b => b.caps.text).map(b => ({ name: b.row.name, memory: b.row.config.ctx ?? b.row.config.numCtx ?? 'not known' })) });
  log('core', `${APP_NAME} ${APP_VERSION} ready`, { url: core.url, data: paths.root });
  return core;
}
