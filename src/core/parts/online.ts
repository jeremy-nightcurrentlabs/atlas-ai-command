// Models on the internet with a key of the owner's own: saving and removing the key, and adding a brain after a clear yes. The work is in brains/online.ts.
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import { ctxFor, onlineModels } from '../brains/online.ts';
import { forgetRounds, hasOnlineKey, isProvider, OnlineKeys, PROVIDERS, setOnlineKeys, type ProviderId } from '../brains/online-shared.ts';

function install({ core, routes, readJson, pin, fail, changed }: PartDeps) {
  const { brains, safety, store } = core;
  const online = () => safety.reach() === 'internet';
  const keys = new OnlineKeys({ file: path.join(core.paths.root, 'online-keys.json'), allowed: online });
  setOnlineKeys(keys);
  const which = (m: RegExpMatchArray): ProviderId => { if (!isProvider(m[1])) throw fail(404, 'Atlas does not know that company.'); return m[1]; };
  const needOnline = (p: ProviderId) => { if (!online()) throw fail(403, `${PROVIDERS[p].company} works on the internet, and your safety setting does not allow that. You can change this on the Safety screen.`); };
  const models = async (p: ProviderId, key?: string) => {
    needOnline(p);
    if (!key && !keys.get(p)) throw fail(409, `There is no key for ${PROVIDERS[p].company} yet.`);
    try { return await onlineModels(p, key); } catch (e) { throw fail(502, `${(e as Error).message}.`); }
  };
  const view = () => ({ allowed: online(), providers: (Object.keys(PROVIDERS) as ProviderId[]).map(id => ({ id, name: PROVIDERS[id].name, company: PROVIDERS[id].company, keyPage: PROVIDERS[id].keyPage, hasKey: hasOnlineKey(id) })) });

  routes['GET /api/online'] = view;
  routes['POST /api/online/(\\w+)/key'] = async (req, _res, _url, m) => {
    pin(req);
    const p = which(m), key = (await readJson(req))?.key;
    if (typeof key !== 'string' || !/^[\x21-\x7e]{8,300}$/.test(key.trim())) throw fail(400, 'That does not look like a key. Copy it once more, without spaces.');
    // Kept only when the company takes it. Looking at its list of models costs nothing.
    if (!(await models(p, key.trim())).length) throw fail(502, `${PROVIDERS[p].company} took the key, but listed no models for it. Look at your account there.`);
    keys.set(p, key.trim());
    store.logChange('owner', `A key for ${PROVIDERS[p].company} was saved`, null, null); changed();
    return view();
  };
  routes['DELETE /api/online/(\\w+)/key'] = (req, _res, _url, m) => {
    pin(req);
    const p = which(m);
    if (keys.get(p)) { keys.set(p, null); store.logChange('owner', `The key for ${PROVIDERS[p].company} was removed`, null, null); changed(); }
    return view();
  };
  routes['GET /api/online/(\\w+)/models'] = async (_req, _res, _url, m) => ({ models: (await models(which(m))).map(({ id, name, ctx, price }) => ({ id, name, ...(ctx ? { ctx } : {}), ...(price ? { price } : {}) })) });
  routes['POST /api/online/(\\w+)/brain'] = async (req, _res, _url, m) => {
    pin(req);
    const p = which(m), b = await readJson(req);
    if (b?.agreed !== true) throw fail(400, 'Atlas needs your clear yes first, because your work leaves this PC.');
    const model = (await models(p)).find(x => x.id === b.model);
    if (!model) throw fail(400, 'Choose one of the models in the list.');
    return brains.view(brains.add({ name: typeof b.name === 'string' && b.name.trim() ? b.name : model.name.slice(0, 80), kind: 'online',
      config: { provider: p, model: model.id, ctx: ctxFor(model), agreedAt: Date.now(), ...(model.price ? { price: model.price } : {}), knows: model.knows ?? {}, ...(model.tools === false ? { tools: false } : {}) } }));
  };
}

export const part: Part = { name: 'online', install, stop: () => { setOnlineKeys(null); forgetRounds(); } };
