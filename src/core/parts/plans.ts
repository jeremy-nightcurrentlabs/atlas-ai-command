// The owner's own ChatGPT or Grok plan as a brain: signing in, signing out, and adding the brain after a clear yes. The work is in brains/chatgpt.ts and brains/grok.ts.
import fs from 'node:fs';
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import { CHATGPT_CTX, ChatGptAccount, setChatGpt } from '../brains/chatgpt.ts';
import { cancelGrokLogin, endGrok, grokLogin, grokLogout, grokStatus, setGrokHome, startGrokLogin } from '../brains/grok.ts';

let mine: ChatGptAccount | null = null;

function install({ core, routes, readJson, pin, fail, changed }: PartDeps) {
  const { brains, safety } = core, root = core.paths.root;
  const online = () => safety.reach() === 'internet';
  const chatgpt = mine = new ChatGptAccount({ file: path.join(root, 'chatgpt-signin.json'), allowed: online, changed });
  setChatGpt(chatgpt); setGrokHome(path.join(fs.realpathSync(root), 'grok'));
  const needOnline = (who: string) => { if (!online()) throw fail(403, `${who} works on the internet, and your safety setting does not allow that. You can change this on the Safety screen.`); };
  const add = async (req: any, kind: 'chatgpt' | 'grok', to: string, plain: string, models: () => Promise<{ id: string; name: string; ctx?: number }[]>) => {
    pin(req);
    const b = await readJson(req);
    if (b?.agreed !== true) throw fail(400, 'Atlas needs your clear yes first, because your work leaves this PC.');
    needOnline(to);
    const m = (await models()).find(x => x.id === b.model);
    if (!m) throw fail(400, 'Choose one of the models in the list.');
    return brains.view(brains.add({ name: typeof b.name === 'string' && b.name.trim() ? b.name : `${plain} ${m.name}`, kind, config: { model: m.id, ctx: m.ctx ?? CHATGPT_CTX, agreedAt: Date.now() } }));
  };

  routes['GET /api/plans/chatgpt'] = async (_q, _r, url) => {
    const v = { ...chatgpt.view(), allowed: online() };
    if (!v.signedIn || !v.allowed || url.searchParams.get('models') !== '1') return v;
    try { return { ...v, models: await chatgpt.models() }; } catch (e) { return { ...v, ...chatgpt.view(), problem: (e as Error).message }; }
  };
  routes['POST /api/plans/chatgpt/sign-in'] = async req => { pin(req); needOnline('ChatGPT'); return chatgpt.start(); };
  routes['POST /api/plans/chatgpt/cancel'] = () => { chatgpt.cancel(); return { ok: true }; };
  routes['POST /api/plans/chatgpt/sign-out'] = async req => { pin(req); return chatgpt.signOut(); };
  routes['POST /api/plans/chatgpt'] = req => add(req, 'chatgpt', 'ChatGPT', 'ChatGPT', () => chatgpt.models());

  routes['GET /api/plans/grok'] = async () => { const l = grokLogin(); return { ...(l.signingIn ? { state: 'signed-out' } : await grokStatus()), ...l, allowed: online() }; };
  routes['POST /api/plans/grok/sign-in'] = async req => { pin(req); needOnline('Grok'); if ((await grokStatus()).state === 'missing') throw fail(409, 'Grok Build was not found on this PC. Install it from xAI first.'); startGrokLogin(changed); return { ok: true }; };
  routes['POST /api/plans/grok/cancel'] = () => { cancelGrokLogin(); return { ok: true }; };
  routes['POST /api/plans/grok/sign-out'] = async req => { pin(req); return { done: await grokLogout() }; };
  routes['POST /api/plans/grok'] = req => add(req, 'grok', 'Grok', '', async () => {
    const s = await grokStatus();
    if (s.state !== 'ready') throw fail(409, 'You are not signed in with Grok yet.');
    return s.models!;
  });
}

export const part: Part = { name: 'plans', install, stop: () => { mine?.cancel(); setChatGpt(null); cancelGrokLogin(); endGrok(); } };
