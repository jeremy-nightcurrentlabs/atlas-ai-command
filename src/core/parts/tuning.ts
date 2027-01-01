// The right size for every model on every computer: worked out from the memory, checked with quick tests, or chosen by the owner.
// The sums are in ../context.ts, the tests in ../tuning.ts, and what other model servers say in ../servers.ts. This part decides
// when they run, keeps what they found with the model, and serves the screen (ui/tuning.js).
import crypto from 'node:crypto';
import os from 'node:os';
import type { Part, PartDeps } from '../parts.ts';
import type { Job } from '../jobs.ts';
import { BASIC, bigger, ctxMb, fileMb, planCtx, sizes } from '../context.ts';
import { makeBrain } from '../brains/adapters.ts';
import { askServer, planOllama } from '../servers.ts';
import { answerRoom } from '../toolbox.ts';
import { aiLog, log } from '../log.ts';
import { readGguf } from '../engines/gguf.ts';
import type { GpuReading } from '../gpu.ts';
import { ownSignIn, runsOnInternet, type Brain } from '../brains/types.ts';
import { togetherMb } from '../governor.ts';
import { GAIN_MB, judge, lower, measure, type Measured, type Reason, type Tuned } from '../tuning.ts';

const REST_MS = 60_000;             // a model is tested by itself only when nobody has needed it for this long
const ASK_AGAIN_MS = 10 * 60_000;   // how often another server is asked what it has loaded
const WAIT_MS = 3 * 60_000;         // for room on the card
const MOST_TRIES = 3, ROUNDS = 5;
const LONGEST = { byItself: 60, asked: 150 };

type Running = { id: string; name: string; ctx: number; done: number; of: number; byItself: boolean; ac: AbortController; why?: string };
/** Tests give other times and memory. ask false: other servers are not asked about their models. */
export type TuningDeps = { ask?: boolean; restMs?: number; ramMb?: () => number; ramFreeMb?: () => number; measure?: typeof measure };

const plain = (m: string) => (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(m) ? 'Nothing answered at that address. Check that the server is running and the address is right.' : m);

export function installTuning(d: PartDeps, o: TuningDeps = {}) {
  const { core, routes, readJson, pin, fail, changed, send } = d, { brains, governor, store, safety } = core;
  const ramMb = o.ramMb ?? (() => os.totalmem() / 1048576), ramFree = o.ramFreeMb ?? (() => os.freemem() / 1048576);
  const byItself = () => store.getSetting('tuning.byItself', true) === true;
  const told = new Map<string, number>(), waiting = new Map<string, NodeJS.Timeout>(), problems = new Map<string, string>(); let running: Running | null = null, closed = false;

  /** The Brains screen looks again when it hears this. */
  const news = () => { send('tuning', running ? { id: running.id, done: running.done } : {}); changed(); };
  /** Models this is about: they write, and they are the owner's own, not one lent by another PC and not a plan at a service. */
  const mine = (b: Brain | undefined): b is Brain => !!b && b.caps.text && !b.pool && !ownSignIn(b);
  const field = (b: Brain) => (b.row.kind === 'ollama' ? 'numCtx' : 'ctx');
  const now = (b: Brain): number | null => (typeof b.row.config[field(b)] === 'number' ? b.row.config[field(b)] : b.managed ? BASIC : null);
  const own = (b: Brain) => b.row.config.ctxAuto === false || (b.managed && b.row.config.ctxAuto !== true && (b.row.config.ctx ?? BASIC) !== BASIC) || (!b.managed && b.row.config.ctxAuto !== true && now(b) !== null);
  /** Atlas can set the size, and does not only have to know it. */
  const sets = (b: Brain) => (b.managed || b.row.kind === 'ollama') && !runsOnInternet(b);
  const tests = (b: Brain) => b.managed || !runsOnInternet(b);
  const mixed = () => store.getSetting<string>('models.runMode', 'gpu') === 'mixed';
  const lengths = new Map<string, number>();
  const most = (b: Brain): number => {
    if (typeof b.row.config.ctxMost === 'number') return b.row.config.ctxMost;
    if (b.row.kind === 'builtin-text' && typeof b.row.config.modelPath === 'string') { const f = b.row.config.modelPath; try { if (!lengths.has(f)) lengths.set(f, readGguf(f).contextLength ?? 131_072); return lengths.get(f)!; } catch { /* not readable just now */ } }
    return 131_072;
  };
  // ---------- models that stay loaded together (parts/together.ts): each gets a part of the card, not all that is left of it

  const together = () => store.getSetting<string[]>('models.together', []).filter(id => brains.get(id));
  /** Atlas decides its size, so it can be made to fit beside others. */
  const bends = (b: Brain) => { const c = b.row.config; return b.row.kind === 'builtin-text' && b.usesLocalGpu && !Array.isArray(c.engineCmd) && typeof c.modelPath === 'string' && typeof c.gpuLayers !== 'number' && !c.vramEstimateMb && !own(b); };
  const shares = (b: Brain, ids = together()) => ids.length > 1 && ids.includes(b.row.id) && bends(b);
  /** What a model takes with the smallest memory. */
  const floorMb = (b: Brain) => { if (!bends(b)) return b.needMb(); const c = b.row.config, kv = c.kvMb ?? 45; return b.needMb() - ctxMb(c.ctx ?? BASIC, c.kvMb) + ctxMb(BASIC, kv) + Math.max(0, kv - 45) * BASIC / 1024 + (c.eyesInRam === true ? fileMb(c.mmprojPath) : 0); };
  /** The card as one of them sees it: its own smallest need, and an equal part of what is left over. FREE is what planCtx keeps for other programs. */
  const partOf = (b: Brain, ids: string[], g: GpuReading): { card: GpuReading; ramMb: number } => {
    const FREE = 2950, all = ids.map(id => brains.get(id)).filter((x): x is Brain => !!x), inRam = g.kind === 'system' || g.kind === 'apple' || !!g.builtIn;
    const most = togetherMb(g, 0), room = inRam ? Math.min(ramMb() * 0.6, most) : most - FREE;
    const mine = floorMb(b) + Math.max(0, room - all.reduce((n, x) => n + floorMb(x), 0)) / Math.max(1, all.filter(bends).length);
    return inRam ? { card: g, ramMb: mine / 0.6 } : { card: { ...g, totalMb: mine + FREE, usedMb: FREE - 350 }, ramMb: ramMb() };
  };
  /** The computer and the model the tests were made with. After a new card, more memory or another file they are made again. */
  const keyOf = (b: Brain) => { const g = governor.lastReading, c = b.row.config; return crypto.createHash('sha256').update(JSON.stringify([g?.name, Math.round((g?.totalMb ?? 0) / 512), Math.round(ramMb() / 1024), b.managed ? fileMb(c.modelPath) : [c.url, c.model], b.managed && mixed(), ...(shares(b) ? together().toSorted() : [])])).digest('hex').slice(0, 16); };
  const kept = (b: Brain): Tuned | null => { const t = b.row.config.tuned as Tuned | undefined; return t && t.key === keyOf(b) ? t : null; };
  /** The settings that go with a size. size: found by the tests; without it the sums decide. */
  const plan = (b: Brain, size?: number, ids = together()): Record<string, any> | null => {
    const g = governor.lastReading, part = g && shares(b, ids) ? partOf(b, ids, g) : null;
    if (b.managed) {
      const c = b.row.config, p = planCtx({ ...b, row: { ...b.row, config: { ...c, ctxAuto: true } }, usesLocalGpu: b.usesLocalGpu, caps: b.caps, needMb: () => b.needMb(), split: () => b.split?.() ?? null } as Brain, part?.card ?? g, !part && mixed(), part?.ramMb ?? ramMb(), size);
      return p && { ctx: p.ctx, kvMb: p.kvMb, ...(p.eyesInRam || c.eyesInRam ? { eyesInRam: p.eyesInRam } : {}), ...(p.gpuLayers === undefined ? {} : { gpuLayers: p.gpuLayers, vramEstimateMb: p.vramEstimateMb }) };
    }
    if (b.row.kind !== 'ollama' || !b.row.config.ctxMost) return null;
    const p = planOllama(b, { most: b.row.config.ctxMost, kvMb: b.row.config.kvMb }, g, ramMb(), size); return { numCtx: p.ctx, kvMb: p.kvMb };
  };
  const differs = (b: Brain, c: Record<string, any>) => Object.entries(c).some(([k, v]) => JSON.stringify(b.row.config[k]) !== JSON.stringify(v));
  const put = (b: Brain, c: Record<string, any>, who = 'atlas') => {
    if (!differs(b, c)) return b;
    const old = now(b), next = brains.update(b.row.id, { config: c }, who);
    if (now(next) !== old && b.managed) { store.run('DELETE FROM measured WHERE brain_id = ?', b.row.id); void governor.renew(b.row.id).catch(() => { /* it is started anew later */ }); }
    if (now(next) !== old) log('core', `${b.row.name} can keep ${now(next)?.toLocaleString('en-US') ?? 'an unknown number of'} tokens in mind on this computer (before: ${old?.toLocaleString('en-US') ?? 'not known'})`);
    return next;
  };

  /** Fits a model to this computer by the sums, and by what the tests found. Never changes what the owner chose. */
  const fit = (b: Brain) => {
    if (!mine(b) || !sets(b) || own(b)) return;
    const c = plan(b, kept(b)?.use); if (c) put(b, { ...c, ctxAuto: true });
  };
  /** What these models would take if they stayed loaded together, and how much each keeps in mind then. */
  const beside = (ids: string[]) => ids.map(id => brains.get(id)).filter((b): b is Brain => !!b).map(b => {
    const c = shares(b, ids) ? plan(b, undefined, ids) : null, next = c ? makeBrain({ ...b.row, config: { ...b.row.config, ...c } }) : b;
    const seen = now(next) === now(b) ? store.get<{ vram_mb: number }>('SELECT vram_mb FROM measured WHERE brain_id = ?', b.row.id)?.vram_mb ?? 0 : 0;
    return { id: b.row.id, needMb: Math.ceil(Math.max(next.needMb(), seen)), ctx: b.caps.text ? now(next) : null };
  });
  /** Asks another server about its model. */
  const learn = async (b: Brain) => {
    if (!mine(b) || b.managed || closed || o.ask === false) return;
    try { await safety.allowBrain(b); } catch { return; }          // the owner does not allow that address at the moment
    told.set(b.row.id, Date.now());
    const t = await askServer(b), cur = brains.get(b.row.id); if (!t || !cur || closed) return;
    const c: Record<string, any> = { ...(t.most ? { ctxMost: t.most } : {}), ...(t.tools === undefined ? {} : { knowsTools: t.tools }), ...(t.kvMb ? { kvMb: t.kvMb } : {}) };
    // A server that decides the size itself: Atlas goes by what it says.
    if (!sets(cur) && !own(cur)) { const n = t.now ?? (cur.row.kind === 'ollama' ? t.most : undefined); if (n) Object.assign(c, { ctx: n, ctxAuto: true }); }
    if (Object.keys(c).length) put(cur, c);
    fit(brains.get(b.row.id)!); changed();
  };

  // ---------- the tests

  const free = async () => { const g = await governor.measure(); return { ramMb: Math.round(ramFree()), cardMb: g?.exact && !g.builtIn && g.kind !== 'system' ? g.freeMb : null }; };
  /** One size, with the model loaded and nobody else using it. */
  const once = async (id: string, r: Running): Promise<Measured> => {
    const b = brains.get(id); if (!b) throw new Error('That brain does not exist');
    const ctx = now(b) ?? 8192, ticket = `tune-${crypto.randomUUID()}`; r.ctx = ctx; r.done = 0; news();
    const stop = () => { governor.cancel(ticket); }; r.ac.signal.addEventListener('abort', stop);
    // Tests that Atlas started by itself give way at once when somebody needs a model. All of them end when Atlas is paused.
    const since = Date.now();
    const watch = setInterval(() => { if (!grant && Date.now() - since > WAIT_MS && governor.snapshotLease(id) !== 'loading') { r.why ??= 'busy'; r.ac.abort(); } if (!governor.isOpen()) { r.why ??= 'paused'; r.ac.abort(); } else if (r.byItself && governor.snapshot().queue.some(q => q.id !== ticket)) { r.why ??= 'needed'; r.ac.abort(); } }, 200); watch.unref();
    let grant: Awaited<ReturnType<typeof governor.acquire>> | undefined;
    const empty: Measured = { ctx, readPerSec: null, write: null, writeFull: null, filled: 0, ramFreeMb: null, cardFreeMb: null, tools: 'unsure', recalled: null };
    try {
      if (r.ac.signal.aborted) throw new Error('stopped');
      try { grant = await governor.acquire({ id: ticket, brainId: id, userId: 'owner', priority: r.byItself ? -10 : 0 }); } catch (e) { if (r.ac.signal.aborted) throw e; return { ...empty, failed: (e as Error).message.slice(0, 200) }; }
      if (r.ac.signal.aborted) throw new Error('stopped');
      const m = await (o.measure ?? measure)(grant.brain, ctx, { signal: r.ac.signal, engineUrl: grant.engineUrl, free, longest: r.byItself ? LONGEST.byItself : LONGEST.asked, step: (done, of) => { r.done = done; r.of = of; news(); } });
      // An engine that was stopped because of a pause did not fail.
      if (m.failed && !governor.isOpen()) { r.why ??= 'paused'; r.ac.abort(); throw new Error('stopped'); }
      return m;
    } finally { clearInterval(watch); r.ac.signal.removeEventListener('abort', stop); grant?.release(); }
  };
  const keep = (id: string, m: Measured, reason: Reason, use: number, done: boolean) => {
    const b = brains.get(id); if (!b) return;
    const t: Tuned = { ...m, at: Date.now(), key: keyOf(b), reason, use, done, tries: (kept(b)?.tries ?? 0) + 1 };
    put(b, { tuned: t, ...(own(b) || !sets(b) ? {} : { ...plan(b, use), ctxAuto: true }) });
    aiLog('--------', 'a model was tested on this computer', { model: b.row.name, ...m, reason, use });
  };

  /** Runs the tests. By itself: only the size it has now, and a smaller one is used from the next start on. Asked for: until the right size is found. */
  const run = async (id: string, itself: boolean): Promise<void> => {
    const b = brains.get(id); if (!mine(b) || !tests(b) || running || closed) return;
    const r: Running = running = { id, name: b.row.name, ctx: now(b) ?? 0, done: 0, of: 4, byItself: itself, ac: new AbortController() }, chosen = together().join(), before = { ...b.row.config };
    problems.delete(id); news();
    try {
      if (!b.managed) await learn(b);
      await safety.allowBrain(b);
      const mayChange = sets(b) && !own(b) && !!plan(b);
      if (!itself && mayChange) put(brains.get(id)!, { ...plan(b), ctxAuto: true });         // a fresh look, without what older tests found
      let best: { m: Measured; reason: Reason } | null = null, down = false, last: { m: Measured; reason: Reason } | null = null;
      for (let i = 0; ; i++) {
        const m = await once(id, r), { reason, roomy } = judge(m, ramMb());
        // Something else fills the memory: less in mind does not help, so the bigger size stays.
        const was = last ?? (itself ? (t => (t && t.reason === 'ram' ? { m: t, reason: t.reason } : null))(kept(brains.get(id)!)) : null);
        if (reason === 'ram' && was?.reason === 'ram' && was.m.ctx > m.ctx && m.ramFreeMb! - was.m.ramFreeMb! < GAIN_MB) { keep(id, was.m, 'ram', was.m.ctx, true); break; }
        if (!mayChange) { keep(id, m, reason, m.ctx, true); if (m.failed && !itself) problems.set(id, plain(m.failed)); break; }
        if (reason === 'good') {
          best = { m, reason };
          const up = bigger(m.ctx);
          if (!itself && !down && roomy && up && i < ROUNDS - 1 && up <= most(b)) {
            const c = plan(brains.get(id)!, up);
            if (c && (c.ctx ?? c.numCtx) === up) { put(brains.get(id)!, c); last = best; continue; }
          }
          keep(id, m, reason, m.ctx, true); break;
        }
        if (best) { keep(id, best.m, 'good', best.m.ctx, true); break; }                      // the step up was one too many
        const use = lower(m, reason); down = true; last = { m, reason };
        if (use >= m.ctx || itself || i >= ROUNDS - 1) { keep(id, m, reason, Math.min(use, m.ctx), use >= m.ctx); if (m.failed && use >= m.ctx) problems.set(id, plain(m.failed)); break; }
        put(brains.get(id)!, plan(brains.get(id)!, use) ?? {});
      }
    } catch (e) {
      // Stopped, or not allowed: everything stays as it was before.
      const c = brains.get(id); if (c && !itself) put(c, { [field(c)]: before[field(c)] ?? BASIC, kvMb: before.kvMb, eyesInRam: before.eyesInRam ?? false, ...(before.gpuLayers === undefined ? {} : { gpuLayers: before.gpuLayers, vramEstimateMb: before.vramEstimateMb }) });
      // The card was divided anew meanwhile: the size from before no longer fits.
      const z = brains.get(id); if (z && together().join() !== chosen) fit(z);
      if (!itself) problems.set(id, r.ac.signal.aborted ? (r.why === 'paused' ? 'The test ended because Atlas was paused. Nothing was changed.' : r.why === 'busy' ? 'There was no room for the test, because other programs or models use the graphics card. Close them and try again. Nothing was changed.' : 'The test was stopped. Nothing was changed.') : plain((e as Error).message));
    } finally { running = null; news(); }
  };

  /** After an answer: when nobody needs the model for a minute and it is still loaded, it is tested, once for this computer. */
  const later = (id: string) => {
    clearTimeout(waiting.get(id)); waiting.delete(id);
    const wants = () => { const b = brains.get(id); if (closed || !byItself() || !mine(b) || !tests(b) || !b.usesLocalGpu || Array.isArray(b.row.config.engineCmd)) return false; const t = kept(b); return !t || (!t.done && t.tries < MOST_TRIES); };
    if (!wants()) return;
    const t = setTimeout(() => {
      waiting.delete(id); const b = brains.get(id); if (!wants() || !b) return;
      if (running || core.jobs.live.size > 0 || !governor.isOpen()) return later(id);
      if (b.managed && governor.snapshotLease(id) !== 'idle') return;                         // it is not loaded only for this
      void run(id, true);
    }, o.restMs ?? REST_MS); t.unref(); waiting.set(id, t);
  };
  const ended = (job: Job) => { const b = brains.get(job.brainId); if (job.kind !== 'text' || !mine(b)) return; later(job.brainId); if (Date.now() - (told.get(job.brainId) ?? 0) > ASK_AGAIN_MS) void learn(b); };
  core.jobs.on('finished', ended);

  // ---------- the screen

  /** The fastest way to load: only for a model that shares the card with ordinary memory. lockMb: what stays locked there. */
  const fastest = (b: Brain) => { const s = b.managed && mixed() ? b.split?.() : null, g = governor.lastReading; return s && g?.exact && b.needMb() + governor.opts.marginMb > g.totalMb ? { on: b.row.config.fastest === true, lockMb: s.ramMb } : null; };

  const view = () => ({ byItself: byItself(), running: running && { id: running.id, name: running.name, ctx: running.ctx, done: running.done, of: running.of, byItself: running.byItself }, brains: brains.list().filter(mine).map(b => {
    const ctx = now(b), c = b.row.config, t = c.tuned as Tuned | undefined, top = most(b), auto = !own(b);
    return { id: b.row.id, name: b.row.name, auto, sets: sets(b), tests: tests(b) && !Array.isArray(c.engineCmd), ctx, most: top, sizes: [...new Set([...sizes(top), ...(top < 262_144 ? [top] : []), ...(ctx ? [ctx] : [])])].sort((x, y) => x - y),
      answer: ctx ? answerRoom(ctx, undefined, c.answerRoom) : null, answerOwn: typeof c.answerRoom === 'number', tools: t && t.tools !== 'unsure' ? t.tools === 'yes' : typeof c.knowsTools === 'boolean' ? c.knowsTools : null,
      fastest: fastest(b), problem: problems.get(b.row.id), tested: t ? { at: t.at, ctx: t.ctx, reason: t.reason, use: t.use, write: t.write, writeFull: t.writeFull, readPerSec: t.readPerSec, ramFreeMb: t.ramFreeMb, late: t.late, stands: t.key === keyOf(b) } : null };
  }) });
  const one = (id: string) => { const b = brains.get(id); if (!mine(b)) throw fail(404, 'That brain does not exist'); return b; };
  routes['GET /api/tuning'] = view;
  routes['POST /api/tuning'] = async req => { pin(req); const x = await readJson(req); if (typeof x?.byItself !== 'boolean') throw fail(400, 'Say what to change'); store.setSetting('tuning.byItself', x.byItself); if (!x.byItself && running?.byItself) running.ac.abort(); return view(); };
  // Before the ones with a model's id, which would take this word for one.
  routes['POST /api/tuning/stop'] = async req => { pin(req); running?.ac.abort(); return view(); };
  routes['POST /api/tuning/([\\w-]+)'] = async (req, _res, _url, m) => {
    pin(req); const b = one(m[1]), x = await readJson(req);
    if (running?.id === b.row.id) throw fail(409, 'This model is being tested. Wait until that has finished, or stop it.');
    const whole = (v: unknown, lo: number, hi: number) => { if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) throw fail(400, `A whole number from ${lo} to ${hi} is needed`); return v as number; };
    problems.delete(b.row.id);
    const c: Record<string, any> = {};
    if (x?.answer !== undefined) c.answerRoom = x.answer === 'auto' ? undefined : whole(x.answer, 256, 131_072);
    if (x?.size === 'auto') { c.ctxAuto = true; if (!sets(b)) c.ctx = undefined; } else if (x?.size !== undefined) { c[field(b)] = whole(x.size, 1024, Math.min(most(b), 1_048_576)); c.ctxAuto = false; }
    if (x?.fastest !== undefined) { if (typeof x.fastest !== 'boolean' || !fastest(b)) throw fail(400, 'Say what to change'); c.fastest = x.fastest; }
    if (!Object.keys(c).length) throw fail(400, 'Say what to change');
    // A model that Atlas split between the card and ordinary memory is split anew for the size the owner chose.
    if (b.managed && c.ctx && typeof b.row.config.gpuLayers === 'number') { const p = plan(b, c.ctx); if (p?.ctx === c.ctx) Object.assign(c, p); }
    const again = c.fastest !== undefined && c.fastest !== (b.row.config.fastest === true);
    const next = put(b, c, 'owner'), g = governor.lastReading, need = next.managed ? (mixed() ? next.split?.()?.leastMb : undefined) ?? next.needMb() : 0;
    if (c.ctx && g?.totalMb && need + governor.opts.marginMb > g.totalMb) problems.set(b.row.id, `With this size the model needs about ${(need / 1024).toFixed(1)} GB of ${g.kind === 'system' || g.builtIn ? '' : 'graphics '}memory, and this PC has ${(g.totalMb / 1024).toFixed(1)} GB. It will not start. Choose a smaller size, or Automatic.`);
    if (again) void governor.renew(b.row.id).catch(() => { /* it is started anew later */ });
    if (x.size === 'auto') { if (next.managed) fit(next); else await learn(next); }
    return view();
  };
  routes['POST /api/tuning/([\\w-]+)/test'] = async (req, _res, _url, m) => {
    pin(req); const b = one(m[1]);
    if (!tests(b)) throw fail(400, 'This brain runs on the internet. There is nothing to test on this PC.');
    if (running && !running.byItself) throw fail(409, `${running.name} is being tested. One at a time.`);
    if (!governor.isOpen()) throw fail(409, 'Atlas is paused. Press Open first.');
    if (running) { running.ac.abort(); for (let i = 0; running && i < 100; i++) await new Promise(r => setTimeout(r, 50)); }
    void run(b.row.id, false); return view();
  };

  const start = () => {
    for (const b of brains.list()) { try { fit(b); } catch (e) { log('core', `the memory of ${b.row.name} was left as it is: ${(e as Error).message}`); } void learn(b); }
    brains.added = b => { try { fit(b); } catch { /* it works as it is */ } void learn(b); };
  };
  start();
  const api = { fit, beside, learn, run, view, stop() { closed = true; running?.ac.abort(); for (const t of waiting.values()) clearTimeout(t); core.jobs.off('finished', ended); } };
  core.parts.tuning = api;
  return api;
}
export const part: Part = { name: 'tuning', install: d => { installTuning(d, d.core.tuningOpts); } };
