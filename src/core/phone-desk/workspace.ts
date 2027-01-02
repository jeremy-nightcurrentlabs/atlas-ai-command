// The Workspace page of the owner's phone (../../ui/member/workspace.js). desk.ts says what the words in this list mean.
import { DeskError, type Allowed } from './desk.ts';

/** Saved versions: what the phone may do with them. Naming who saves, and where a project is sent to, is set on the PC. */
const GIT = new Set(['stage', 'stage-all', 'unstage', 'save', 'undo-file', 'branch', 'switch', 'fetch', 'pull', 'push']);

export const workspaceDesk: Allowed[] = [
  { ask: 'GET /workspaces/<ws>/tree' },
  { ask: 'GET /workspaces/<ws>/file', exact: true },
  { ask: 'GET /workspaces/<ws>/raw' },
  { ask: 'GET /workspaces/<ws>/search' },
  { ask: 'POST /workspaces/<ws>/file' },
  { ask: 'POST /workspaces/<ws>/folder', check(a) { if (a.body?.other !== undefined) throw new DeskError(400, 'No such address'); } },
  { ask: 'POST /workspaces/<ws>/rename' },
  { ask: 'POST /workspaces/<ws>/delete' },
  { ask: 'GET /workspaces/<ws>/kept' },
  { ask: 'GET /workspaces/<ws>/kept/text', exact: true },
  { ask: 'POST /workspaces/<ws>/restore' },
  { ask: 'GET /workspaces/<ws>/git' },
  { ask: 'GET /workspaces/<ws>/git/diff', exact: true },
  { ask: 'GET /workspaces/<ws>/git/log' },
  { ask: 'GET /workspaces/<ws>/git/version' },
  { ask: 'GET /workspaces/<ws>/git/branches' },
  { ask: 'POST /workspaces/<ws>/git', check(a) { if (!GIT.has(a.body?.action)) throw new DeskError(403, 'That can only be done on the PC'); } },
  { ask: 'GET /ide/<ws>/tests' },
  { ask: 'POST /ide/<ws>/tests' },
  { ask: 'POST /ide/<ws>/tests/stop' },
];
