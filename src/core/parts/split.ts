// Shared Model Split, for the screens: who may borrow this card, and whether big models here may use other PCs' cards. The work is in ../split.ts.
import type { Part } from '../parts.ts';

export const part: Part = {
  name: 'split',
  install({ core, routes, readJson, pin, changed }) {
    routes['GET /api/split'] = () => core.split.view();
    routes['POST /api/split'] = async req => { pin(req); return core.split.set(await readJson(req)); };
    routes['POST /api/split/lend'] = async req => { pin(req); return core.split.setLend(await readJson(req)); };
    // Taking your own card back is never held up by a PIN.
    routes['POST /api/split/back'] = () => core.split.takeBack();
    core.split.on('change', changed);
  },
};
