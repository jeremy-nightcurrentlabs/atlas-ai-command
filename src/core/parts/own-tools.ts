// Tools the owner makes: the routes for the Tools screen, and the tool a brain uses to suggest one.
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import { OwnTools } from '../own-tools.ts';

const live: { core: Core; own: OwnTools }[] = [];   // one per running core
const ID = '([0-9a-f]{10})';
type M = RegExpMatchArray;

function install(d: PartDeps) {
  const { core } = d;
  const own = new OwnTools({
    store: core.store, dataDir: core.paths.root, tools: core.tools,
    allowUrl: url => core.safety.allowUrl(url),
    terminal: () => core.parts.terminal,
    onChange: () => d.changed(),
  });
  core.parts.ownTools = { list: () => own.list() };
  live.push({ core, own });

  Object.assign(d.routes, {
    'GET /api/own-tools': () => ({ tools: own.list(), commands: !!core.parts.terminal }),
    'POST /api/own-tools': async (req: any) => { d.pin(req); const t = await own.add(await d.readJson(req)); return own.list().find(x => x.id === t.id); },
    [`PATCH /api/own-tools/${ID}`]: async (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); await own.update(m[1], await d.readJson(req)); return own.list().find(x => x.id === m[1]); },
    [`DELETE /api/own-tools/${ID}`]: (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); own.remove(m[1]); return { ok: true }; },
    [`POST /api/own-tools/${ID}/approve`]: (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); own.approve(m[1]); return own.list().find(x => x.id === m[1]); },
    // The owner pressing "Try it" is the owner's own action, so nothing is asked first. The safety setting still applies.
    [`POST /api/own-tools/${ID}/try`]: async (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); return own.tryOnce(m[1], (await d.readJson(req))?.args); },
  });

  const text = { type: 'string' };
  core.tools.register({
    name: 'suggest_tool', title: 'Suggest a new tool', group: 'Your own tools', risk: 'look',
    description: 'Suggests a new tool that would be useful to have. Nothing is created: the suggestion is saved as a draft, and it only becomes a tool if the owner approves it on the Tools screen. '
      + 'Kinds: "instructions" (give "text": a saved way of doing something, handed back when the tool is used), '
      + '"web" (give "method" GET or POST and "url"; {placeholders} may appear only in the path and after the question mark, never in the name of the service; for POST an optional JSON "body" with text placeholders inside quotes), '
      + '"command" (give "workspaceId", "program" and "args", a list where each entry is one argument). '
      + 'Declare every {placeholder} in "params".',
    parameters: { type: 'object', required: ['name', 'title', 'description', 'kind'], properties: {
      name: { ...text, description: '2 to 40 lower case letters, digits or underscores.' },
      title: { ...text, description: 'A few plain words for the owner.' },
      description: { ...text, description: 'What a brain should use the tool for.' },
      kind: { ...text, enum: ['instructions', 'web', 'command'] },
      params: { type: 'array', description: 'Up to 12 details to fill in.', items: { type: 'object', required: ['name'], properties: { name: text, description: text, type: { ...text, enum: ['text', 'number', 'yesno'] }, required: { type: 'boolean' } } } },
      text: { ...text, description: 'For instructions.' },
      method: { ...text, enum: ['GET', 'POST'] }, url: text, body: text,
      secretHeaderName: { ...text, description: 'For web: the name of a header that should carry a key. Only the owner can type the key itself.' },
      workspaceId: text, program: text, args: { type: 'array', items: text },
    } },
    async run(a, ctx) {
      const t = await own.suggest(a, ctx.space);
      return `The suggestion "${t.title}" was saved as a draft. It does not exist as a tool yet and cannot be used: the owner has to approve it on the Tools screen first. Tell the person that.`;
    },
  });
}

export const part: Part = {
  name: 'own-tools',
  install,
  stop() {
    for (let i = live.length - 1; i >= 0; i--) if (live[i].core.jobs.closing) { live[i].own.close(); live.splice(i, 1); }
  },
};
