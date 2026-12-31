// Asking another PC to share, for the screens: the questions that wait here, and the ones this PC sent. The work is in ../asks.ts.
import type { Part } from '../parts.ts';

export const part: Part = {
  name: 'asks',
  install({ core, routes, readJson, pin, changed }) {
    const { asks } = core;
    asks.on('change', changed);
    routes['GET /api/asks'] = () => asks.view();
    routes['POST /api/asks'] = async req => { pin(req); return asks.ask(await readJson(req)); };
    // Saying no, and taking back what was asked, need no PIN.
    routes['POST /api/asks/([0-9a-f]{16})'] = async (req, _res, _u, m) => { const b = await readJson(req); if (b?.yes !== false) pin(req); return asks.decide(m[1], b); };
    routes['DELETE /api/asks/([0-9a-f]{16})'] = (_req, _res, _u, m) => asks.drop(m[1]);
  },
};
