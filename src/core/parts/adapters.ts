// Adapters for models on this PC: taking them in, turning them on and off, going back to an earlier version, and deleting them.
// The files are in ../adapters.ts, the screen is ui/codeforge-adapters.js, and the tests that let one be turned on are in parts/benchmarks.ts.
//
//   - Nothing is ever turned on by itself. It takes a finished comparison on this PC that found the model better with this very file, at
//     this strength, with this very model, and then the owner's own yes. What a file or its maker says about its quality counts for nothing.
//   - Once turned on it stays on without the comparisons and without anything else of CodeForge. Only its own switch and the owner end it.
//   - It is off at once when the file, or the model under it, is no longer the one that was tested.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { AdapterStore, fits, modelMark, MOST_BYTES, refOf, STRENGTHS, type Active, type Adapter, type Version } from '../adapters.ts';
import type { Brain } from '../brains/types.ts';
import { log } from '../log.ts';
import type { Part } from '../parts.ts';

/** What stands in a brain's settings beside loraPath. A comparison keeps it, so that its result belongs to one file, one model and one strength. */
export type Laid = { id: string; version: number; sha256: string; mark: string; strength: number; model: string };
type Setup = { solved: number; firstTry: number; of: number; tokens: number; seconds: number; byCategory?: Record<string, { solved: number; of: number }> };
/** One comparison, as parts/benchmarks.ts tells it. */
export type Score = { runId: string; at: number; brainName: string; finished: boolean; tasks: number; rounds?: number; lora?: Laid; setups: Partial<Record<'stock' | 'runtime' | 'adapter' | 'both', Setup>>; against: Partial<Record<'runtime' | 'adapter' | 'both', { gained: number; lost: number; p?: number; verdict: string } | null>> | null };

/** The one rule for turning on. */
export const passed = (s: Score, v: { sha256: string }, mark: string, strength: number): boolean =>
  s.finished === true && s.against?.adapter?.verdict === 'better' && s.lora?.sha256 === v.sha256 && s.lora.mark === mark && s.lora.strength === strength;

// Comparison history is newest first. A later failure supersedes an earlier pass.
function latestPassed(all: Score[], v: Version, mark: string, strength: number) {
  const latest = all.find(s => s.finished === true && s.lora?.sha256 === v.sha256 && s.lora.mark === mark && s.lora.strength === strength);
  return !!latest && passed(latest, v, mark, strength);
}

export const part: Part = {
  name: 'adapters',
  install({ core, routes, readJson, pin, fail, changed }) {
    const store = new AdapterStore(core.paths.root), { brains, governor } = core, { kept } = store;
    const on = (): boolean => core.parts.codeforge?.on('adapters') === true;
    const mine = (b: Brain | undefined): b is Brain => !!b && b.row.kind === 'builtin-text' && !b.pool && typeof b.row.config.modelPath === 'string';
    const markOf = (b: Brain): string | null => { try { return modelMark(b.row.config.modelPath); } catch { return null; } };
    const scores = (ref: string): Score[] => { try { const l = core.parts.benchmarks?.scoresFor(ref); return Array.isArray(l) ? l : []; } catch { return []; } };
    const laid = (id: string, v: Version, model: string, mark: string, strength: number) => ({ loraPath: store.file(v), lora: { id: refOf(id, v.version), version: v.version, sha256: v.sha256, mark, strength, model } satisfies Laid });

    /** The strengths at which it passed with this model. */
    const strengths = (all: Score[], v: Version, mark: string | null) => STRENGTHS.filter(n => mark !== null && latestPassed(all, v, mark, n));

    /** Why what is on for this brain can no longer be used, or null. */
    const wrong = (b: Brain, a: Active): string | null => {
      const v = store.version(a.id, a.version);
      if (!v || v.sha256 !== a.sha256 || !store.whole(v)) return 'Its adapter was turned off, because the file is missing or was changed.';
      return b.row.config.modelPath === a.model && markOf(b) === a.mark ? null : 'Its adapter was turned off, because the model file is not the one it was tested with.';
    };
    /** Brings every brain in line with what is turned on. Called at the start, after each change, and when the switch is used. */
    const apply = () => {
      const use = on(), known = new Set(brains.list().map(b => b.row.id)); let news = false;
      if (!brains.unread) for (const id of Object.keys(kept.on)) if (!known.has(id)) { delete kept.on[id]; news = true; }
      for (const b of brains.list().filter(mine)) {
        const id = b.row.id, a = kept.on[id], no = a && use ? wrong(b, a) : null;
        if (no) { delete kept.on[id]; kept.problems[id] = no; news = true; const of = store.get(a.id); if (of) store.note(of, { what: 'stopped', version: a.version, brain: b.row.name }); log('core', `${b.row.name}: ${no}`); }
        const v = a && use && !no ? store.version(a.id, a.version)! : null, c = b.row.config;
        // A path that was put there by hand has no `lora` beside it, and is left alone.
        if (!v && !c.lora) continue;
        const next = v ? laid(a.id, v, a.model, a.mark, a.strength) : { loraPath: undefined, lora: undefined }; if (JSON.stringify([c.loraPath, c.lora]) === JSON.stringify([next.loraPath, next.lora])) continue;
        brains.update(id, { config: next }, 'atlas');
        core.store.run('DELETE FROM measured WHERE brain_id = ?', id);
        void governor.renew(id).catch(() => { /* it is started anew later */ });
      }
      if (news) store.save();
    };

    const view = () => {
      const list = brains.list().filter(mine).map(b => ({ b, mark: markOf(b) }));
      return { on: on(), strengths: STRENGTHS,
        brains: list.map(({ b }) => ({ id: b.row.id, name: b.row.name, active: kept.on[b.row.id] ? (({ id, version, strength }) => ({ id, version, strength }))(kept.on[b.row.id]) : null, problem: kept.problems[b.row.id] })),
        adapters: kept.adapters.map(a => ({ id: a.id, name: a.name, log: a.log, versions: a.versions.map(v => {
          const all = scores(refOf(a.id, v.version)).filter(s => s.lora?.sha256 === v.sha256), fit = list.filter(({ b }) => fits(store.file(v), b.row.config.modelPath));
          return { version: v.version, bytes: v.bytes, sha256: v.sha256, addedAt: v.addedAt, info: v.info, fits: fit.map(({ b }) => b.row.id),
            passed: Object.fromEntries(fit.map(({ b, mark }) => [b.row.id, strengths(all, v, mark)])),
            scores: all.map(s => ({ runId: s.runId, at: s.at, brainName: s.brainName, models: fit.filter(x => x.mark === s.lora!.mark).map(x => x.b.row.id), finished: s.finished, tasks: s.tasks, strength: s.lora!.strength, setups: s.setups, against: s.against })) };
        }) })) };
    };

    const find = (m: RegExpMatchArray): { a: Adapter; v: Version } => { const a = store.get(m[1]), v = a && store.version(a.id, Number(m[2])); if (!a || !v) throw fail(404, 'That adapter does not exist'); return { a, v }; };
    const usedBy = (id: string, version: number) => Object.entries(kept.on).filter(([, x]) => x.id === id && x.version === version).map(([b]) => brains.get(b)?.row.name ?? b);
    const needOn = () => { if (!on()) throw fail(409, 'CodeForge Adapters is off. Turn it on first.'); };
    const done = () => { store.save(); apply(); changed(); return view(); };

    // ---------- a file comes in: first what it will be, then the file itself
    const coming = new Map<string, { name: string; to?: string; bytes: number; until: number }>();
    routes['GET /api/adapters'] = view;
    routes['POST /api/adapters/import'] = async req => {
      pin(req); needOn(); const b = await readJson(req), bytes = b?.bytes;
      if (!Number.isSafeInteger(bytes) || bytes < 0) throw fail(400, 'That value is not allowed');
      if (bytes > MOST_BYTES) throw fail(413, 'That file is too large for an adapter.');
      if (b.to !== undefined && !store.get(String(b.to))) throw fail(404, 'That adapter does not exist');
      for (const [k, c] of coming) if (c.until < Date.now()) coming.delete(k);
      const id = crypto.randomBytes(18).toString('base64url'); coming.set(id, { name: String(b.name ?? ''), to: b.to === undefined ? undefined : String(b.to), bytes, until: Date.now() + 600_000 }); return { id };
    };
    routes['POST /api/adapters/import/([\\w-]+)'] = async (req, _res, _url, m) => {
      const c = coming.get(m[1]); coming.delete(m[1]); if (!c || c.until < Date.now()) throw fail(409, 'This took too long. Choose the file again.');
      const file = path.join(store.dir, `${crypto.randomUUID()}.part`); let got = 0;
      try {
        await pipeline(req, new Transform({ transform(x, _e, next) { got += x.length; next(got > c.bytes ? fail(400, 'The file did not arrive whole. Try again.') : null, x); } }), fs.createWriteStream(file, { mode: 0o600, flags: 'wx' }));
        if (got !== c.bytes) throw fail(400, 'The file did not arrive whole. Try again.');
        needOn(); let x; try { x = store.add(file, c.name, c.to); } catch (e) { throw fail(400, (e as Error).message); }
        core.store.logChange('owner', `adapter added: ${x.adapter.name}, version ${x.version.version}`, null, x.version.sha256); changed();
        return { added: { id: x.adapter.id, name: x.adapter.name, version: x.version.version }, view: view() };
      } finally { fs.rmSync(file, { force: true }); }
    };
    routes['GET /api/adapters/([\\w-]+)/(\\d+)/file'] = (_req, res, _url, m) => {
      const { a, v } = find(m), file = store.file(v); if (!fs.existsSync(file)) throw fail(404, 'The file of this version is missing or was changed, so it cannot be used.');
      const name = [a.name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'adapter', `v${v.version}.gguf`].join(' ');
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Length': fs.statSync(file).size, 'Content-Disposition': `attachment; filename="adapter-v${v.version}.gguf"; filename*=UTF-8''${encodeURIComponent(name)}` });
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res); return undefined;
    };

    // ---------- on, off, back and gone
    routes['POST /api/adapters/([\\w-]+)/(\\d+)/on'] = async (req, _res, _url, m) => {
      pin(req); needOn(); const { a, v } = find(m), x = await readJson(req), b = brains.get(String(x?.brainId));
      if (!mine(b)) throw fail(404, 'That brain does not exist');
      if (!STRENGTHS.includes(x.strength)) throw fail(400, 'That value is not allowed');
      if (x.approve !== true) throw fail(400, 'An adapter is only turned on with your own yes.');
      if (!store.whole(v)) throw fail(409, 'The file of this version is missing or was changed, so it cannot be used.');
      if (!fits(store.file(v), b.row.config.modelPath)) throw fail(409, 'This adapter was made for another model.');
      const mark = markOf(b); if (!mark) throw fail(409, 'The model file cannot be read just now.');
      if (!latestPassed(scores(refOf(a.id, v.version)), v, mark, x.strength)) throw fail(409, 'This version has not passed a test with this brain at this strength, so it stays off.');
      const was = kept.on[b.row.id];
      kept.on[b.row.id] = { id: a.id, version: v.version, sha256: v.sha256, strength: x.strength, mark, model: b.row.config.modelPath, approvedAt: Date.now() }; delete kept.problems[b.row.id];
      store.note(a, { what: was?.id === a.id && was.version > v.version ? 'back' : 'on', version: v.version, brain: b.row.name, strength: x.strength });
      core.store.logChange('owner', `adapter turned on for ${b.row.name}: ${a.name}, version ${v.version}`, was ? refOf(was.id, was.version) : null, JSON.stringify({ sha256: v.sha256, strength: x.strength }));
      return done();
    };
    routes['POST /api/adapters/off'] = async req => {
      pin(req); const x = await readJson(req), id = String(x?.brainId), was = kept.on[id]; delete kept.problems[id];
      if (was) { delete kept.on[id]; const a = store.get(was.id), brain = brains.get(id)?.row.name ?? id; if (a) store.note(a, { what: 'off', version: was.version, brain }); core.store.logChange('owner', `adapter turned off for ${brain}`, refOf(was.id, was.version), null); }
      return done();
    };
    routes['DELETE /api/adapters/([\\w-]+)/(\\d+)'] = (req, _res, _url, m) => {
      pin(req); const { a, v } = find(m), by = usedBy(a.id, v.version); if (by.length) throw fail(409, `This version is on for ${by.join(', ')}. Turn it off first.`);
      try { store.remove(a, v); } catch { throw fail(409, 'The file is still in use. Try again in a moment.'); }
      core.store.logChange('owner', `adapter deleted: ${a.name}, version ${v.version}`, v.sha256, null); changed(); return view();
    };

    core.parts.adapters = {
      apply, view,
      academyEntry(hash: string) {
        for (const a of kept.adapters) {
          const v = a.versions.find(item => item.sha256 === hash);
          if (v) {
            const ref = refOf(a.id, v.version);
            return { ref, name: a.name, version: v.version, active: on() ? usedBy(a.id, v.version) : [],
              result: core.parts.benchmarks?.summaryFor?.(ref, hash) };
          }
        }
        return null;
      },
      // Use the same GGUF validation and store as a manual import. Keep the original in Academy.
      addAcademy(bytes: Buffer, name: string) {
        needOn();
        const file = path.join(store.dir, `${crypto.randomUUID()}.part`);
        try {
          fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
          const x = store.add(file, name);
          core.store.logChange('owner', `adapter added: ${x.adapter.name}, version ${x.version.version}`, null, x.version.sha256);
          changed();
        } catch (e) { throw fail(400, (e as Error).message); }
        finally { fs.rmSync(file, { force: true }); }
      },
      /** For the comparisons: every version that fits this brain, tested or not. */
      forBenchmark(brainId: string) { const b = brains.get(brainId); return !on() || !mine(b) ? [] : kept.adapters.flatMap(a => a.versions.filter(v => fits(store.file(v), b.row.config.modelPath)).map(v => ({ id: refOf(a.id, v.version), name: a.name, version: v.version }))); },
      /** For the comparisons: a copy of a brain's settings with only this adapter, or with none. It changes no brain and turns nothing on. */
      configWith(config: Record<string, any>, ref: string | null, strength = 1): Record<string, any> {
        const { loraPath: _p, lora: _l, ...rest } = config; if (ref === null) return rest;
        const [id, n] = ref.split('@'), v = store.version(id, Number(n)); if (!on() || !v || !store.whole(v)) throw new Error('That adapter does not exist');
        if (!STRENGTHS.includes(strength)) throw new Error('That value is not allowed');
        if (!fits(store.file(v), rest.modelPath)) throw new Error('This adapter was made for another model.');
        return { ...rest, ...laid(id, v, rest.modelPath, modelMark(rest.modelPath), strength) };
      },
    };
    apply();
  },
};
