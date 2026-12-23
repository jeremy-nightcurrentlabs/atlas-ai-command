// The temperatures, for the screens: the levels the owner set, and changing them. The work is in ../heat.ts.
import type { Part } from '../parts.ts';

export const part: Part = {
  name: 'heat',
  install({ core, routes, readJson, pin, changed }) {
    routes['GET /api/heat'] = () => core.heat.view();
    routes['POST /api/heat'] = async req => { pin(req); return core.heat.set(await readJson(req)); };
    core.heat.on('change', changed);
  },
};
