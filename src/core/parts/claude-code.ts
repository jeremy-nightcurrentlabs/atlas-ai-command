// The owner's own Claude Code as a brain: is it there and signed in, and adding it after a clear yes. The work itself is in brains/claude-code.ts.
import type { Part, PartDeps } from '../parts.ts';
import { CLAUDE_CTX, CLAUDE_MODELS, claudeStatus, endClaude } from '../brains/claude-code.ts';

const NOT_READY: Record<string, string> = {
  missing: 'Claude Code was not found on this PC. Install it first.', old: 'This Claude Code is too old for Atlas. Update it with "claude update".',
  'signed-out': 'Claude Code is not signed in. Open it and sign in there first.', unknown: 'Claude Code did not say whether it is signed in. Open it once, then look again.',
};

function install({ core, routes, readJson, pin, fail }: PartDeps) {
  const { brains, safety } = core;
  routes['GET /api/claude-code'] = async (_q, _r, url) => ({ ...await claudeStatus(url.searchParams.get('fresh') === '1'), allowed: safety.reach() === 'internet', models: CLAUDE_MODELS });
  routes['POST /api/claude-code'] = async req => {
    pin(req);
    const b = await readJson(req);
    if (b?.agreed !== true) throw fail(400, 'Atlas needs your clear yes first, because your work leaves this PC.');
    if (safety.reach() !== 'internet') throw fail(403, 'Claude Code sends your work to the internet, and your safety setting does not allow that. You can change this on the Safety screen.');
    const s = await claudeStatus(true);
    if (s.state !== 'ready') throw fail(409, NOT_READY[s.state]);
    const model = typeof b.model === 'string' ? b.model : '';
    const name = typeof b.name === 'string' && b.name.trim() ? b.name : 'My Claude Code';
    return brains.view(brains.add({ name, kind: 'claude-code', config: { model, ctx: CLAUDE_CTX, agreedAt: Date.now() } }));
  };
}

export const part: Part = { name: 'claudeCode', install, stop: () => endClaude() };
