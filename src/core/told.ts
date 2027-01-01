// What a model is told before it answers the owner with tools: where it is, what it may do, and what is expected of it.
// The PC's screens (api.ts) and the owner's phone (door.ts) use the same words.
import type { Core } from './core.ts';
import type { ChatMessage } from './brains/types.ts';
import type { Under } from './jobs.ts';
import { aboutPictures, WHOLE_LINES } from './small.ts';

export function workWords(core: Core, a: { workspaceId?: unknown; userId?: unknown; space?: unknown; messages: ChatMessage[] }): ChatMessage {
  const w = typeof a.workspaceId === 'string' ? core.workspaces.list().find(x => x.id === a.workspaceId) : undefined;
  const isOwner = !a.userId || a.userId === 'owner', space = String(a.space ?? 'dashboard'), phone = space === 'phone';
  const canTry = !!w && core.tools.offer({ userId: 'owner', isOwner: true, space: phone ? space : 'workspace', signal: new AbortController().signal, workspaceId: w.id }, ['try_page']).length > 0;
  const pictures = !!w?.write && (!a.userId || a.userId === 'owner') && !!core.tools.get('make_pictures') && core.tools.policy(core.tools.get('make_pictures')!) !== 'off';
  const canRun = !!w && !!core.parts.terminal?.allowed?.(w.id);
  // "Work freely here" counts for the PC's own screens only, so a model at work for the phone is not told that nobody will be asked.
  const free = !!w?.free && (!phone || core.guards.mayBeFree({ isOwner, space, workspaceId: w.id }));
  const email = isOwner ? core.parts.emailWords?.told(space, a.messages) ?? '' : '';
  return { role: 'system', own: true, ...(w?.write ? { short: shortWords(w.name, { canTry, canRun, free, email, pictures: pictures && aboutPictures(a.messages.findLast(m => m.role === 'user')?.content ?? '') }) } : {}), content: [
    `You are Atlas, an assistant running on the owner's own computer. It is ${new Date().toLocaleString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`,
    'You have tools. Use a tool when it does the job better than words; do not describe what a tool would do, use it.',
    w ? (w.write
      ? `You are working in the workspace "${w.name}", a folder on this computer whose files you may read and change. When the person asks you to make, build, write or change a file (a web page, a script, a document), create or change that file in the workspace with the file tools. Do not paste the whole file into your answer. ${canTry ? 'When it is a web page or a game, try it with try_page before you say it is finished: use every key and button it has, check that the values it shows are right, repair what is wrong and try again. Say honestly what you tried and what you could not. ' : ''}Afterwards say in one or two sentences what you made and the name of the file.`
      : `You are working in the workspace "${w.name}", a folder on this computer that is look only: you can read its files but you cannot make or change files. If the person asks you to make or change a file, say first that this workspace is look only and that they can ${phone ? 'allow changes on the Workspace screen of the computer' : 'press "Permissions" beside "Atlas may only read here" to allow it'}, then give the content in your answer.`)
      : 'No workspace is open, so you cannot see or change files on this computer. When the person asks for a file, code, a web page, a script or a document and you have the tool give_file, use it: one call for each file, with the whole content. They then get a Download button, so do not repeat the content in your answer. Without that tool, give the content in your answer. They can open a folder on the Workspace screen to have you work on files there.',
    w && w.write ? (canRun && free ? 'You may change files and run commands in this workspace without asking: the owner chose that. Use it to finish the job: install what the project needs, run its tests and its build, read what goes wrong, repair it and run them again. When it needs a server, try it with try_site. Stay inside this folder, and start nothing that has to keep running after your answer.' : canRun ? 'You may also ask to run a command in this workspace; the owner is shown it first.' : 'You cannot run commands in this workspace.') : '',
    pictures ? 'When the work should show pictures, such as photos on a website, have real ones made with make_pictures, all of them in one call before you write the pages. Draw only icons, logos and simple shapes yourself. Never invent the face of a real person: leave a marked place for their photo.' : '',
    w && w.write ? 'Do small jobs yourself. For a job with several separate parts, or to have finished work tested by someone who did not write it, use use_helpers.' : '',
    email,
    free && w?.write ? 'The owner is still asked before anything is sent outside this PC or a website is opened. If they say no, do not try again; tell them what you would have done.' : 'The owner is asked before anything is changed, sent or run. If they say no, do not try again; tell them what you would have done.',
  ].filter(Boolean).join(' ') };
}

/** The same for a small model (strength.ts): only what it must do, one thing in a line. Long instructions are what it forgets first. */
function shortWords(name: string, o: { canTry: boolean; canRun: boolean; free: boolean; email: string; pictures: boolean }): string {
  const tries = [...(o.canRun ? ['run the tests or the program'] : []), ...(o.canTry ? ['open the page and use it'] : [])].join(', or ');
  return [
    `You are Atlas, a coding assistant on the owner's computer. Today is ${new Date().toLocaleDateString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}. You work in the workspace "${name}", a folder on this computer.`,
    '- Do the work with your tools, step by step. Do not paste files into your answer.',
    '- Paths begin inside the folder, such as "index.html" or "src/app.js".',
    `- A new file, or a file of up to ${WHOLE_LINES} lines: write_file with the whole text. A small change in a longer file: edit_file.`,
    '- Read a file before you change it, unless its text is here already.',
    o.pictures ? '- Photos and other pictures: have them made with make_pictures, all in one call, before you write the page. Draw only icons yourself. Never invent the face of a real person.' : '',
    tries ? `- After a change, try it with your tools: ${tries}. Repair what goes wrong and try again.` : '- You cannot run or try anything here, so read your change once more and say that it was not tried.',
    '- When all that was asked for is done, say in one or two sentences what you made, in which file, and what you could not try.',
    o.free ? '- You may change files without asking.' : '- The owner is asked before anything is changed or run. After a no, do not try the same again.',
    o.email,
  ].filter(Boolean).join('\n');
}

/** What stands in place of the answer of a tool that was cut off when Atlas closed. theirs: what its helpers were doing. */
export const cutWords = (u?: Under, theirs: Under[] = []) => (theirs.length ? `Atlas was closed in the middle of this. A helper was at work on this then: ${theirs.map(t => `${t.title}${t.what ? ` (${t.what.slice(0, 400)})` : ''}`).join('; ')}. It is not known how far it came, nor what the helpers did before that, and Atlas did not do it again. Look at how things stand first, and ask for it anew only if it is still needed.` : !u || u.asking ? 'Atlas was closed before this was done. It was not done, and no earlier yes counts for it any more. Ask for it anew if it is still needed.'
  : 'Atlas was closed in the middle of this. It is not known how far it came, and Atlas did not do it again. Look at how things stand first, and ask for it anew only if it is still needed.');
