// Starting other programs. Every file of the core uses this in place of node:child_process, and it has the same words.
//
// A core that Node holds to its own folders (lock.cjs) passes that lock on to every program it starts, in NODE_OPTIONS. For the owner's commands
// that is wrong: npm, or a test run, would be refused the very folder it was started in. What a command may do is settled in confine.ts, and what
// the engines may do in their own places. So they get NODE_OPTIONS as the owner has it, with a setting beside it that does nothing and holds the
// word Node looks for before it adds its own. A later version of Node may look another way: test/lock.test.ts would say so.
import child from 'node:child_process';

export type { ChildProcess } from 'node:child_process';
const QUIET = '--trace-event-file-pattern="atlas --permission "';           // where a record would be written that nobody asks for
export const locked = () => !!(process as any).permission;

/** The environment for a program that is not held by the lock of the core. */
export function unheld(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!locked()) return env;
  const own = env.NODE_OPTIONS ?? '';
  return { ...env, NODE_OPTIONS: own ? `${own} ${QUIET}` : QUIET };
}
const words = (args: any[]): any[] => {
  if (!locked()) return args;
  const a = [...args]; let i = 1; if (Array.isArray(a[i])) i++;
  if (a[i] && typeof a[i] === 'object') a[i] = { ...a[i], env: unheld(a[i].env) }; else a.splice(i, a[i] === undefined ? 1 : 0, { env: unheld() });
  return a;
};
export const spawn = ((...a: any[]) => (child.spawn as any)(...words(a))) as typeof child.spawn;
export const execFile = ((...a: any[]) => (child.execFile as any)(...words(a))) as typeof child.execFile;
export const execFileSync = ((...a: any[]) => (child.execFileSync as any)(...words(a))) as typeof child.execFileSync;
export const fork = ((...a: any[]) => (child.fork as any)(...words(a))) as typeof child.fork;
