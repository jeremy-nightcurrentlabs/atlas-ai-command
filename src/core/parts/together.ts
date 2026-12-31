// Several models on one graphics card. The owner chooses which ones stay loaded; Atlas divides the card between them, loads them,
// and loads them again after something else needed the room. Loading and making room is the Governor's work (../governor.ts), and
// how much each model keeps in mind beside the others is worked out in tuning.ts.
import type { Part, PartDeps } from '../parts.ts';
import type { Brain } from '../brains/types.ts';
import { togetherMb } from '../governor.ts';

const KEY = 'models.together', MOST = 16;

function installTogether({ core, routes, readJson, pin, fail, changed }: PartDeps) {
  const { brains, governor, store } = core;
  /** Models that Atlas itself loads on this PC's card. A server of somebody else decides for itself what it keeps. */
  const can = (b: Brain | undefined): b is Brain => !!b?.managed && b.usesLocalGpu && !b.pool;
  const chosen = () => store.getSetting<string[]>(KEY, []).filter(id => can(brains.get(id)));
  /** One model alone may use all there is, as it always could. */
  const roomMb = (n: number) => { const r = governor.lastReading; return r ? Math.max(0, Math.floor(n < 2 && !r.exact ? r.totalMb : togetherMb(r, governor.opts.marginMb))) : 0; };
  /** One model alone may share ordinary memory, where the owner allows that: then only a part of it has to fit on the card. */
  const needs = (ids: string[]) => {
    const all: { id: string; needMb: number; ctx: number | null }[] = core.parts.tuning.beside(ids);
    if (all.length !== 1 || store.getSetting<string>('models.runMode', 'gpu') !== 'mixed') return all;
    const least = brains.get(all[0].id)?.split?.()?.leastMb;
    return least && all[0].needMb > roomMb(1) ? [{ ...all[0], needMb: least }] : all;
  };
  const sum = (l: { needMb: number }[]) => l.reduce((n, x) => n + x.needMb, 0);

  /** ids: tried out, nothing is changed. */
  const view = (ids = chosen()) => {
    const kept = chosen(), fitted = new Map(needs(ids).map(x => [x.id, x])), loaded = new Map(governor.snapshot().loaded.map(l => [l.brainId, l]));
    return {
      chosen: kept, card: governor.lastReading ? { name: governor.lastReading.name, totalMb: governor.lastReading.totalMb, exact: governor.lastReading.exact } : null, roomMb: roomMb(ids.length), needMb: sum([...fitted.values()]), fits: sum([...fitted.values()]) <= roomMb(ids.length),
      models: brains.list().filter(can).map(b => {
        const id = b.row.id, f = fitted.get(id) ?? core.parts.tuning.beside([id])[0], l = loaded.get(id);
        return { id, name: b.row.name, kind: b.caps.video ? 'video' : b.caps.image ? 'picture' : 'text', needMb: f.needMb, ctx: f.ctx, state: l?.state ?? null,
          why: kept.includes(id) && !l ? (governor.isOpen() ? governor.keptReason(id) : 'Atlas is paused. It loads when you press Open.') : null };
      }),
    };
  };

  const set = (ids: string[]) => {
    const before = chosen();
    store.setSetting(KEY, ids);
    // Those that stay get a part of the card, and those that no longer do may have all of it again.
    for (const id of new Set([...before, ...ids])) { const b = brains.get(id); if (b) core.parts.tuning.fit(b); }
    governor.keep(ids);
    changed();
  };
  const listOf = (v: unknown): string[] => {
    if (!Array.isArray(v) || v.length > MOST || v.some(x => typeof x !== 'string')) throw fail(400, `Choose up to ${MOST} models`);
    const ids = [...new Set(v as string[])];
    for (const id of ids) if (!can(brains.get(id))) throw fail(400, 'One of these models cannot be kept loaded, because Atlas does not run it on this graphics card');
    return ids;
  };

  routes['GET /api/together'] = (_req, _res, url) => { const ask = url.searchParams.get('ids'); return view(ask === null ? undefined : listOf(ask.split(',').filter(Boolean))); };
  routes['POST /api/together'] = async req => {
    pin(req);
    const ids = listOf((await readJson(req))?.ids), need = sum(needs(ids));
    if (ids.length && need > roomMb(ids.length)) throw fail(409, `These models need about ${(need / 1024).toFixed(1)} GB together, and ${(roomMb(ids.length) / 1024).toFixed(1)} GB can be used. Choose fewer or smaller ones.`);
    set(ids);
    return view();
  };

  governor.keep(chosen());
  core.parts.together = { view, set,
    has: (id: string) => chosen().includes(id),
    /** The owner unloaded or removed it: it does not come back by itself. */
    drop(id: string) { const now = store.getSetting<string[]>(KEY, []); if (now.includes(id)) set(now.filter(x => x !== id && can(brains.get(x)))); } };
}
export const part: Part = { name: 'together', install: installTogether };
