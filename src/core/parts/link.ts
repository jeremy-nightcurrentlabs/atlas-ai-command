// Linking two PCs, for the screens: looking around, asking, and answering. The work is in ../link.ts.
import type { Part } from '../parts.ts';

export const part: Part = {
  name: 'link',
  install({ core, routes, readJson, pin, changed }) {
    const l = core.linking;
    l.on('change', changed);
    routes['GET /api/link'] = () => l.view();
    routes['POST /api/link/stop'] = () => l.shut();
    routes['POST /api/link/look'] = async req => { pin(req); await l.look(); return l.view(); };
    routes['POST /api/link/ask'] = async req => { pin(req); return l.ask(await readJson(req)); };
    routes['POST /api/link/undo'] = async req => { pin(req); return l.undo(); };
    routes['POST /api/link/cancel'] = () => l.cancel();
    routes['POST /api/link/firewall'] = async req => { pin(req); return l.openWall(); };
    // Saying no needs no PIN.
    routes['POST /api/link/asks/([0-9a-f]{32})'] = async (req, _res, _u, m) => { const b = await readJson(req); if (b?.yes !== false) pin(req); return l.decide(m[1], b?.yes); };
  },
};
