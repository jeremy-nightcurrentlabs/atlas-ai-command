// Handing files over: the tool a brain uses to give somebody a file, and the owner's own way to download one.
// Invited people download theirs through the door (door.ts).
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import type { ToolCtx } from '../tools/types.ts';

// Where files can be shown for download: the page for invited people and the owner's phone, and Try it. A chat room has no place for them, and
// in a workspace the file tools write the real files.
const canShow = (core: Core, ctx: ToolCtx) => ['door', 'dashboard', 'phone'].includes(ctx.space) && !ctx.workspaceId
  // Another PC's own Atlas writes files there itself.
  && !core.people.get(ctx.userId)?.pc;

/** What a brain is told before it answers an invited person. Null where no file could be handed over. */
export function wordsForGuest(core: Core, userId: string): { role: 'system'; content: string; own: true } | null {
  if (core.people.get(userId)?.pc) return null;
  if (!core.tools.offer({ userId, isOwner: false, space: 'door', signal: new AbortController().signal }, ['give_file']).length) return null;
  return { role: 'system', own: true, content: 'You are Atlas, a helpful assistant. '
    // The answer may be written by a brain that cannot use tools, or on another PC: then the words themselves must do.
    + 'When the person asks for a file, code, a web page, a script or a document and you have the tool give_file, use it: one call for each file, with the whole content. The person then gets a Download button. '
    + 'Do not repeat the content in your answer; say in one or two sentences what you made. If you do not have that tool, write each file in full in its own code block, with its name just before it. '
    + 'You cannot see or change files on any computer.' };
}

function install({ core, routes }: PartDeps) {
  const { handed, tools, jobs, people } = core;
  tools.register({
    name: 'give_file', title: 'Hand over a file', group: 'Everyday', risk: 'look', usual: 'allow', everyone: true,
    description: 'Gives the person a file to download. Always use it when they ask for a file, code, a web page, a website, a script or a document. One call per file, with the whole content, never a part of it. The same name again replaces the earlier file.',
    parameters: { type: 'object', required: ['name', 'content'], properties: {
      name: { type: 'string', description: 'File name with its ending, for example index.html or site/style.css.' },
      content: { type: 'string', description: 'The whole text of the file.' },
    } },
    available: ctx => canShow(core, ctx),
    summary: a => `Hand over the file "${String(a.name).slice(0, 200)}" as a download`,
    async run(a, ctx) {
      if (!ctx.jobId) throw new Error('A file can only be handed over as part of an answer.');
      const f = handed.give(ctx.jobId, ctx.userId, a.name, a.content);
      return `${f.replaced ? 'The earlier file was replaced. ' : ''}The person can now download "${f.name}" (${f.size} bytes) under your answer. Do not repeat its content.`;
    },
  });
  routes['GET /api/jobs/([\\w-]+)/files/([0-9a-f]{16})'] = (_req, res, _u, m) => handed.send(res, HEADERS, 'owner', m[1], m[2]);
  routes['GET /api/jobs/([\\w-]+)/files\\.zip'] = (_req, res, _u, m) => handed.send(res, HEADERS, 'owner', m[1]);
  jobs.on('settled', job => handed.finished(job.id));
  people.on('removed', id => handed.forget(id));
}
const HEADERS = { 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' };

export const part: Part = { name: 'handed', install };
