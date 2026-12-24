// New versions of Atlas: looking, downloading and installing, each when the owner presses for it (see updates.ts).
import type { Part } from '../parts.ts';
import { Updates } from '../updates.ts';
import { log } from '../log.ts';

let updates: Updates;
export const part: Part = {
  name: 'updates',
  install(d) {
    const core = d.core, store = core.store;
    const daily = () => store.getSetting<boolean | null>('safety.updates', null);
    let told = 0, was = '';
    updates = core.parts.updates = new Updates(core.paths.root, () => daily() === true, () => {
      const v = updates.view(); if (v.doing === was && v.percent !== null && v.percent < 100 && Date.now() - told < 400) return;
      told = Date.now(); was = v.doing ?? ''; d.changed();
    }, core.updatesOpts);
    const u = updates;
    const view = () => ({ ...u.view(), notes: u.found?.notes ?? '', daily: daily() });
    // Long work goes on behind the answer. What goes wrong is said in the view.
    const go = (p: Promise<void>, done?: string) => { p.then(() => { if (done) store.logChange('owner', done, null, null); }, e => log('updates', (e as Error).message)); return view(); };
    Object.assign(d.routes, {
      'GET /api/updates': view,
      'POST /api/updates/look': async () => { await u.look().catch(() => { /* said in the view */ }); return view(); },
      'POST /api/updates/download': (req: any) => { d.pin(req); return go(u.download(), `Atlas ${u.found?.version} downloaded`); },
      'POST /api/updates/stop': () => { u.cancel(); return view(); },
      'POST /api/updates/install': (req: any) => { d.pin(req); return go(u.install(), `Atlas ${u.found?.version} installed`); },
      'POST /api/updates/daily': async (req: any) => {
        d.pin(req); const { on } = await d.readJson(req); if (typeof on !== 'boolean') throw d.fail(400, 'Choose yes or no');
        store.setSetting('safety.updates', on); d.changed();
        if (on && !u.view().doing) void u.look().catch(() => {});
        return view();
      },
    });
    u.start();
  },
  state: () => ({ ...updates.view(), daily: null }),
  stop: () => updates.stop(),
};
