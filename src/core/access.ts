// Something is off that a request needs: the tools of this conversation, all tools, or the way to the internet. Then the owner is asked right in
// the conversation, with the same card as for any other question, and after a yes the work goes on by itself. What was allowed stays allowed,
// so nobody is asked twice. Only the owner is asked, only on the screens of this PC, and never by a model on another PC.
import type { Core } from './core.ts';
import type { Job } from './jobs.ts';
import type { ToolCall, ToolCtx, ToolSpec } from './tools/types.ts';
import { workWords } from './told.ts';

/** What a model is offered in place of all tools while they are off. */
export const ACCESS = 'ask_for_tools';
export const ACCESS_TOOL: ToolSpec = { name: ACCESS, description: 'Tools are off right now, so you cannot open websites, search, read or change files, set reminders or do anything else outside this conversation. When the request needs something like that, use this: the person is asked to turn tools on, and you can go on after a yes. Do not use it for questions you can answer by yourself. Never say that you did or tried something without tools.',
  parameters: { type: 'object', required: ['for'], properties: { for: { type: 'string', description: 'What you would do with them, in a few words.' } } } };
/** Tools that need the way to the internet. */
export const WEB = new Set(['look_up', 'read_web_page', 'open_website']);
const ROOMS = new Set(['dashboard', 'workspace', 'home:pc']);

/** May the person be asked for access during this request? */
export const mayAsk = (job: Job, ctx: ToolCtx) => job.mayAsk === true && !job.refusedAccess && ctx.isOwner && !ctx.remote && !ctx.later && !job.helperOf && ROOMS.has(ctx.space);

/** What is off, and how each is turned on. */
function missing(core: Core, job: Job, web: boolean, tool: string) {
  const out: { title: string; what: string; on: () => void; risk: 'change' | 'outside' }[] = [], def = core.tools.get(tool);
  if (!core.tools.enabled()) out.push({ title: 'Turn on tools', what: 'Tools are off for all of Atlas. Your yes turns them on.', on: () => { core.tools.setEnabled(true); }, risk: 'change' });
  if (!job.useTools) out.push({ title: 'Turn on tools', what: 'Your yes turns on "Let Atlas use tools" for your conversations on this screen.', on: () => { job.useTools = true; job.granted = true; }, risk: 'change' });
  if (web && core.safety.reach() !== 'internet') out.push({ title: 'Use the internet', what: 'Your yes changes the setting "Where may Atlas send your work?" to "Internet services too", for all of Atlas.', on: () => { core.safety.set({ reach: 'internet' }); }, risk: 'outside' });
  if (web && def && core.tools.policy(def) === 'off') out.push({ title: `Turn on the tool "${def.title}"`, what: `The tool "${def.title}" is off. Your yes turns it on.`, on: () => { core.tools.setPolicy(tool, 'default'); }, risk: 'outside' });
  return out;
}

/** Asks for what this use of a tool still needs. null: nothing is missing, or nobody can be asked. ok: it may go on. */
export async function access(core: Core, job: Job, ctx: ToolCtx, call: ToolCall): Promise<{ ok: boolean; text: string } | null> {
  const own = call.name === ACCESS, web = WEB.has(call.name); if (!own && !web) return null;
  const list = missing(core, job, web, call.name), a = call.args ?? {};
  if (!list.length) return own ? { ok: true, text: 'Tools are on. Go on with what was asked.' } : null;
  if (!mayAsk(job, ctx)) return own ? { ok: false, text: 'The person was not asked. Answer without tools, and say what you could not do.' } : null;
  const wish = String(web ? a.address ?? a.search ?? '' : a.for ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), why = wish ? `${web ? a.address ? 'To open this website' : 'To look this up' : 'Atlas wants them for this'}: ${wish}${/[.!?]$/.test(wish) ? '' : '.'} ` : '';
  const titles = [...new Set(list.map(x => x.title))];
  const said = await core.tools.askAccess(ctx, { title: titles.map((t, i) => (i ? t.charAt(0).toLowerCase() + t.slice(1) : t)).join(', and '), summary: why + list.map(x => x.what).join(' '), risk: list.some(x => x.risk === 'outside') ? 'outside' : 'change' });
  if (ctx.signal.aborted) return { ok: false, text: 'Stopped.' };
  if (said !== true) { job.refusedAccess = true; return { ok: false, text: `${said === 'nobody' ? 'The person was asked to allow this and did not answer' : 'The person was asked to allow this and said no'}, so nothing was opened or done. Tell them that in one sentence, and say nothing about the website or the result. Answer the rest from what you know.` }; }
  for (const x of list) x.on();
  if (!own) return null;
  return { ok: true, text: `The person said yes, and tools are on now. Go on with what was asked, and use them.${job.space === 'workspace' ? `\n${workWords(core, { workspaceId: job.workspaceId, userId: job.userId, space: job.space, messages: job.messages! }).content}` : ''}` };
}
