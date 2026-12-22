// GitHub: issues, pull requests and new repositories, for the projects in the owner's workspaces.
//
//   - Atlas talks to one fixed address (api.github.com) and only after the owner signed in, and only while
//     "May Atlas send your projects to GitHub?" on the Safety screen says yes.
//   - Two ways to sign in, both the owner's own click: the sign-in git already saved on this PC (asked of git when it
//     is needed and held in memory only), or an access key the owner pastes (kept in a private file in the data folder).
//   - The key is never shown, never written to the log or the list of changes, never in an error, never given to a brain.
//   - What comes back was written by other people: it is cleaned, cut to a size, and never treated as instructions.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { Store } from './store.ts';
import { writeFileAtomic, type Paths } from './paths.ts';

export class GitHubError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const API = 'https://api.github.com';
const VERSION = '2022-11-28';
const TIMEOUT = 30_000;
const MAX_ANSWER = 12 * 1024 * 1024;       // bytes of one answer
export const MAX_TITLE = 250, MAX_BODY = 5000;     // of what is sent: a question to the owner can then show all of it
const MAX_READ = 20_000;                   // characters of one description or comment
const MAX_PATCH = 60_000;                  // characters of one file's changes
const MAX_PATCHES = 400_000;               // and of all of them together
export const OFF = 'Sending to and fetching from GitHub is turned off on the Safety screen.';
const NOT_IN = 'Atlas is not signed in to GitHub. The owner signs in on the Workspace screen, under Changes.';
const NO_SAVED = 'Git on this PC has no saved GitHub sign-in that Atlas could use. Send a project to GitHub once, so git asks you to sign in, or paste an access key instead.';

/** For tests only: a stand-in for the GitHub address, and for the git program that is asked for the saved sign-in. Nothing a workspace or a setting can reach. */
export const githubTest: { base: string | null; git: { program: string; args: string[] } | null } = { base: null, git: null };

/** Text from somebody else, made safe to show: no control characters, none that turn the reading direction round, none that are invisible. */
export function clean(v: unknown, max = MAX_READ): string {
  if (typeof v !== 'string') return '';
  const t = v.slice(0, max * 2).replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/gu, '');
  return t.length > max || v.length > max * 2 ? t.slice(0, max) + '\n[The rest was left out because it is long.]' : t;
}
const line = (v: unknown, max = 300) => (typeof v === 'string' ? clean(v.slice(0, max * 2), max * 2) : '').replace(/\s+/g, ' ').trim().slice(0, max);

export type Repo = { owner: string; name: string };
/** The GitHub project an address belongs to, or null when it is not plainly one on github.com. */
export function repoOf(address: string): Repo | null {
  const m = /^(?:https:\/\/(?:[^@/?#\s]*@)?github\.com\/|ssh:\/\/(?:git@)?github\.com\/|git@github\.com:)([A-Za-z0-9][A-Za-z0-9_-]{0,99})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i.exec(address);
  return m && !/^\.+$/.test(m[2]) ? { owner: m[1], name: m[2] } : null;
}
export const repoUrl = (r: Repo) => `https://github.com/${r.owner}/${r.name}`;

export type SignIn = 'pc' | 'key';
type Call = { method?: 'GET' | 'POST' | 'PATCH' | 'PUT'; body?: unknown; signal?: AbortSignal };

export type Issue = { number: number; title: string; state: string; author: string; comments: number; updatedAt: number; labels: string[] };
export type Comment = { author: string; at: number; text: string };
export type Pull = { number: number; title: string; state: 'open' | 'closed' | 'merged'; draft: boolean; author: string; from: string; into: string; updatedAt: number };
export type PullFile = { path: string; was: string; change: string; added: number; removed: number; patch: string; cut: boolean };
export type Check = { name: string; state: 'passed' | 'failed' | 'waiting' | 'other' };

export class GitHub {
  private store: Store;
  private paths: Paths;
  private allowed: () => boolean;
  private base: string;
  private git: { program: string; args: string[] };
  private held = '';                          // the sign-in git gave, in memory only
  private me: { login: string; name: string } | null = null;
  constructor(d: { store: Store; paths: Paths; allowed: () => boolean; base?: string | null; git?: { program: string; args: string[] } | null }) {
    this.store = d.store; this.paths = d.paths; this.allowed = d.allowed;
    this.base = d.base ?? API; this.git = d.git ?? { program: 'git', args: [] };
  }

  // ---------- signing in

  private keyFile() { return path.join(this.paths.root, 'github-key.json'); }
  private savedKey(): string { try { const k = JSON.parse(fs.readFileSync(this.keyFile(), 'utf8'))?.key; return typeof k === 'string' ? k : ''; } catch { return ''; } }
  how(): SignIn | null { const v = this.store.getSetting<unknown>('github.signIn', null); return v === 'pc' || (v === 'key' && fs.existsSync(this.keyFile())) ? v as SignIn : null; }
  signedIn(): boolean { return this.how() !== null; }
  /** May anything be asked of GitHub at all right now? */
  ready(): boolean { return this.allowed() && this.signedIn(); }
  private need() { if (!this.allowed()) throw new GitHubError(403, OFF); if (!this.signedIn()) throw new GitHubError(409, NOT_IN); }

  private static goodKey(k: string) { return k.length >= 8 && k.length <= 1000 && /^[\x21-\x7e]+$/.test(k); }

  /** Asks git for the GitHub sign-in it saved on this PC. Git is told never to ask anybody anything, and runs in Atlas's own folder, never in a workspace. */
  private fromGit(): Promise<string> {
    const env: Record<string, string | undefined> = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', LC_ALL: 'C', GIT_CEILING_DIRECTORIES: path.dirname(this.paths.root) };
    // Nothing in the environment may point git at some project's own settings, or make it write what it says to a file.
    for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|NAMESPACE|CONFIG|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|TRACE\w*|CURL_VERBOSE)$|^GCM_TRACE\w*$/i.test(k)) delete env[k];
    return new Promise((resolve, reject) => {
      const no = () => reject(new GitHubError(409, NO_SAVED));      // git's own words could hold a name or a key, so they are not passed on
      const child = execFile(this.git.program, [...this.git.args, '-c', 'credential.interactive=false', 'credential', 'fill'], { cwd: this.paths.root, env: env as NodeJS.ProcessEnv, timeout: 20_000, maxBuffer: 64 * 1024, windowsHide: true }, (err, out) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new GitHubError(501, 'Git is not installed on this PC, so there is no saved sign-in to use. Paste an access key instead.'));
        const key = /^password=(.*)$/m.exec(String(out ?? ''))?.[1]?.trim() ?? '';
        if (err || !GitHub.goodKey(key)) return no();
        resolve(key);
      });
      child.stdin?.on('error', () => { /* git ended first; the answer above says so */ });
      child.stdin?.end('protocol=https\nhost=github.com\n\n');
    });
  }
  private async key(): Promise<string> {
    if (this.how() === 'key') { const k = this.savedKey(); if (!k) throw new GitHubError(409, NOT_IN); return k; }
    return this.held ||= await this.fromGit();
  }

  /** Signs in one of the two ways. The sign-in is tried first, and only kept when GitHub accepts it. */
  async signIn(b: { how?: unknown; key?: unknown }) {
    if (!this.allowed()) throw new GitHubError(403, OFF);
    if (b?.how !== 'pc' && b?.how !== 'key') throw new GitHubError(400, 'Choose how to sign in');
    let key: string;
    if (b.how === 'key') {
      key = typeof b.key === 'string' ? b.key.trim() : '';
      if (!GitHub.goodKey(key)) throw new GitHubError(400, 'Paste the access key you made on GitHub. It is one long word without spaces.');
    } else key = await this.fromGit();
    const me = GitHub.person(await this.ask('/user', {}, key));
    if (b.how === 'key') { writeFileAtomic(this.keyFile(), JSON.stringify({ key })); this.held = ''; }
    else { fs.rmSync(this.keyFile(), { force: true }); this.held = key; }
    this.store.setSetting('github.signIn', b.how);
    this.me = me;
    return this.status();
  }
  /** Atlas forgets the sign-in. What git itself saved on this PC stays as it is. */
  signOut() {
    this.held = ''; this.me = null;
    fs.rmSync(this.keyFile(), { force: true });
    this.store.setSetting('github.signIn', null);
    return { allowed: this.allowed(), signedIn: false, how: null, login: '', name: '', problem: '' };
  }
  async status() {
    const how = this.how(), out = { allowed: this.allowed(), signedIn: how !== null, how, login: '', name: '', problem: '' };
    if (how && out.allowed) { try { Object.assign(out, await this.whoAmI()); } catch (e) { out.problem = (e as Error).message; } }
    return out;
  }
  private static person(u: any) { return { login: line(u?.login, 100), name: line(u?.name, 100) }; }
  async whoAmI() { return this.me ??= GitHub.person(await this.call('/user')); }

  // ---------- one request

  private async call(to: string, o: Call = {}): Promise<any> {
    this.need();
    const key = await this.key();
    try { return await this.ask(to, o, key); }
    catch (e) {
      // What git saved can run out and be replaced by git: asked for again, once. A refused sign-in did nothing, so trying again is safe.
      if ((e as GitHubError).status !== 401 || this.how() !== 'pc') throw e;
      this.held = '';
      const again = await this.key();
      if (again === key) throw e;
      return this.ask(to, o, again);
    }
  }

  private async ask(to: string, o: Call, key: string): Promise<any> {
    if (!this.allowed()) throw new GitHubError(403, OFF);
    const method = o.method ?? 'GET', home = new URL(this.base);
    const limit = AbortSignal.timeout(TIMEOUT), signal = o.signal ? AbortSignal.any([o.signal, limit]) : limit;
    // GitHub's words are passed on without the key, should they ever hold it.
    const without = (s: string) => s.split(key).join('(key)');
    let url = new URL(this.base + to), res: Response;
    try {
      for (let hop = 0; ; hop++) {
        res = await fetch(url, { method, redirect: 'manual', signal, body: o.body === undefined ? undefined : JSON.stringify(o.body),
          headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': VERSION, 'User-Agent': 'Atlas', Authorization: `Bearer ${key}`, ...(o.body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
        if (res.status < 300 || res.status >= 400) break;
        // A renamed project answers with its new place. Followed for reading only, and never to another address: the sign-in goes with it.
        await res.body?.cancel().catch(() => {});
        const next = new URL(res.headers.get('location') ?? '', url);
        if (method !== 'GET' || hop >= 2 || next.origin !== home.origin) throw new GitHubError(409, 'This project has moved on GitHub. Set its new address under Sends to, and try again.');
        url = next;
      }
      const text = await GitHub.read(res);
      let data: any = null;
      try { data = text ? JSON.parse(text) : null; } catch { if (res.ok) throw new GitHubError(502, 'GitHub answered with something Atlas could not read. Try again in a moment.'); }
      if (res.ok) return data;
      throw new GitHubError(res.status, without(GitHub.refusal(res, data)));
    } catch (e) {
      if (e instanceof GitHubError) throw e;
      if (o.signal?.aborted) throw new GitHubError(499, 'Stopped.');
      if (limit.aborted) throw new GitHubError(504, method === 'GET' ? 'GitHub took too long to answer. Try again in a moment.' : 'GitHub took too long to answer. Look on GitHub whether it was done before you try again.');
      throw new GitHubError(502, 'GitHub could not be reached. Check that this PC is on the internet, and try again.');   // never the raw error
    }
  }
  private static async read(res: Response): Promise<string> {
    if (!res.body) return '';
    const parts: Uint8Array[] = []; let n = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > MAX_ANSWER) { await reader.cancel().catch(() => {}); throw new GitHubError(413, 'GitHub sent more than Atlas takes in at once. Open this one on GitHub instead.'); }
      parts.push(value);
    }
    return Buffer.concat(parts).toString('utf8');
  }
  private static refusal(res: Response, data: any): string {
    const said = [data?.message, ...(Array.isArray(data?.errors) ? data.errors.map((e: any) => typeof e === 'string' ? e : e?.message ?? '') : [])].map(s => line(s, 200)).filter(Boolean).join('. ');
    const more = said ? ` GitHub said: ${said.replace(/[.]*$/, '.')}` : '';
    if (res.status === 401) return 'GitHub did not accept the sign-in. It may have run out. Sign out and sign in again on the Workspace screen.';
    if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')))) return 'GitHub asks Atlas to wait, because there were many requests in a short time. Try again later.';
    if (res.status === 403) return `This sign-in is not allowed to do that. An access key needs the right permissions for this project.${more}`;
    if (res.status === 404) return 'GitHub did not find that, or this sign-in may not see it. An access key must be given this project when it is made.';
    if (res.status === 410) return `That is switched off or was deleted on GitHub.${more}`;
    if (res.status === 405 || res.status === 409) return `GitHub cannot do that right now.${more}`;
    if (res.status >= 500) return 'GitHub has a problem at the moment. Try again later.';
    return `GitHub did not accept that.${more}`;
  }

  // ---------- repositories

  async repos() {
    const list = await this.call('/user/repos?per_page=100&sort=pushed');
    return (Array.isArray(list) ? list : []).map((r: any) => ({ repo: repoOf(`https://github.com/${r?.full_name}`), private: r?.private === true, about: line(r?.description, 200), pushedAt: at(r?.pushed_at) }))
      .filter(r => r.repo).map(({ repo, ...r }) => ({ ...r, name: `${repo!.owner}/${repo!.name}`, url: repoUrl(repo!) }));
  }
  /** Makes a new, empty repository in the owner's own account. Private unless the owner chose otherwise. */
  async createRepo(b: { name?: unknown; about?: unknown; private?: unknown }): Promise<Repo> {
    if (typeof b.name !== 'string' || !/^[A-Za-z0-9._-]{1,100}$/.test(b.name) || /^\.+$/.test(b.name) || /\.git$/i.test(b.name)) throw new GitHubError(400, 'A project name on GitHub may use letters, numbers, dashes, dots and underscores, without spaces');
    if (b.private !== undefined && typeof b.private !== 'boolean') throw new GitHubError(400, 'Choose private or public');
    if (b.about !== undefined && (typeof b.about !== 'string' || b.about.length > 300)) throw new GitHubError(400, 'The description can be up to 300 characters long');
    const r = await this.call('/user/repos', { method: 'POST', body: { name: b.name, description: line(b.about ?? ''), private: b.private !== false, auto_init: false } });
    const repo = repoOf(`https://github.com/${r?.full_name}`);
    if (!repo) throw new GitHubError(502, 'GitHub made the project, but its answer could not be read. Look on GitHub for its address, and connect it by hand.');
    return repo;
  }

  // ---------- issues

  private at(r: Repo, rest: string) { return `/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}${rest}`; }
  private static num(n: unknown): number { const v = Number(n); if (!Number.isInteger(v) || v < 1 || v > 1e9) throw new GitHubError(400, 'Which number is meant is not clear'); return v; }
  private static state(s: unknown): 'open' | 'closed' | 'all' { return s === 'closed' || s === 'all' ? s : 'open'; }

  /** The newest issues. GitHub mixes pull requests into the same list; they are left out here. */
  async issues(r: Repo, state?: unknown, signal?: AbortSignal): Promise<Issue[]> {
    const list = await this.call(this.at(r, `/issues?state=${GitHub.state(state)}&sort=updated&per_page=100`), { signal });
    return (Array.isArray(list) ? list : []).filter((i: any) => !i?.pull_request).slice(0, 50).map(issue);
  }
  async issue(r: Repo, n: unknown, signal?: AbortSignal): Promise<Issue & { text: string; talk: Comment[] }> {
    const i = await this.call(this.at(r, `/issues/${GitHub.num(n)}`), { signal });
    if (i?.pull_request) throw new GitHubError(400, 'That number is a pull request, not an issue.');
    return { ...issue(i), text: clean(i?.body), talk: await this.talk(r, GitHub.num(n), Number(i?.comments) || 0, signal) };
  }
  /** The latest comments, oldest first. */
  private async talk(r: Repo, n: number, count: number, signal?: AbortSignal): Promise<Comment[]> {
    if (!count) return [];
    const list = await this.call(this.at(r, `/issues/${n}/comments?per_page=50&page=${Math.max(1, Math.ceil(count / 50))}`), { signal });
    return (Array.isArray(list) ? list : []).map((c: any) => ({ author: line(c?.user?.login, 100), at: at(c?.created_at), text: clean(c?.body, 8000) }));
  }
  async newIssue(r: Repo, b: { title?: unknown; text?: unknown }) { const i = await this.call(this.at(r, '/issues'), { method: 'POST', body: { title: title(b.title), body: body(b.text, true) } }); return { number: GitHub.num(i?.number) }; }
  /** A comment on an issue or on a pull request: GitHub keeps both in the same place. */
  async comment(r: Repo, n: unknown, text: unknown) { await this.call(this.at(r, `/issues/${GitHub.num(n)}/comments`), { method: 'POST', body: { body: body(text) } }); return { ok: true }; }
  async setIssue(r: Repo, n: unknown, open: boolean) { await this.call(this.at(r, `/issues/${GitHub.num(n)}`), { method: 'PATCH', body: { state: open ? 'open' : 'closed' } }); return { ok: true }; }

  // ---------- pull requests

  async pulls(r: Repo, state?: unknown, signal?: AbortSignal): Promise<Pull[]> {
    const list = await this.call(this.at(r, `/pulls?state=${GitHub.state(state)}&sort=updated&direction=desc&per_page=50`), { signal });
    return (Array.isArray(list) ? list : []).map(pull);
  }
  async pull(r: Repo, n: unknown, signal?: AbortSignal) {
    const num = GitHub.num(n);
    const p = await this.call(this.at(r, `/pulls/${num}`), { signal });
    const sha = /^[0-9a-f]{40,64}$/.test(p?.head?.sha) ? p.head.sha as string : '';
    const [list, checks, talk] = await Promise.all([this.call(this.at(r, `/pulls/${num}/files?per_page=100`), { signal }), this.checks(r, sha, signal), this.talk(r, num, Number(p?.comments) || 0, signal)]);
    let left = MAX_PATCHES;
    const files: PullFile[] = (Array.isArray(list) ? list : []).map((f: any) => {
      const whole = typeof f?.patch === 'string' ? f.patch as string : '', room = Math.min(MAX_PATCH, left);
      const cut = whole.length > room;
      // Cut at the end of a line, so what is left still reads as changes.
      const patch = clean(cut ? whole.slice(0, Math.max(0, whole.lastIndexOf('\n', room))) : whole, MAX_PATCH);
      left -= patch.length;
      return { path: line(f?.filename, 400), was: line(f?.previous_filename, 400), change: ['added', 'removed', 'renamed'].includes(f?.status) ? f.status : 'changed', added: Number(f?.additions) || 0, removed: Number(f?.deletions) || 0, patch, cut };
    });
    return { ...pull(p), text: clean(p?.body), sha, canMerge: typeof p?.mergeable === 'boolean' ? p.mergeable as boolean : null, fileCount: Number(p?.changed_files) || files.length, files, checks, talk };
  }
  /** What automatic checks said. null when this sign-in may not see them. */
  private async checks(r: Repo, sha: string, signal?: AbortSignal): Promise<Check[] | null> {
    if (!sha) return null;
    // Not every sign-in may see these, and a pull request can be read without them. Being stopped is another matter.
    const or = (e: GitHubError) => { if (e.status === 403 || e.status === 404) return null; throw e; };
    const [runs, old] = await Promise.all([this.call(this.at(r, `/commits/${sha}/check-runs?per_page=100`), { signal }).catch(or), this.call(this.at(r, `/commits/${sha}/status?per_page=100`), { signal }).catch(or)]);
    if (!runs && !old) return null;
    const word = (v: unknown): Check['state'] => v === 'success' ? 'passed' : ['failure', 'error', 'timed_out', 'cancelled', 'action_required'].includes(v as string) ? 'failed' : v === 'pending' ? 'waiting' : 'other';
    return [...(runs?.check_runs ?? []).map((c: any) => ({ name: line(c?.name, 120), state: c?.status === 'completed' ? word(c?.conclusion) : 'waiting' as const })),
      ...(old?.statuses ?? []).map((s: any) => ({ name: line(s?.context, 120), state: word(s?.state) }))];
  }
  /** Asks to have one branch taken into another. Without a branch to go into: the project's main one. */
  async newPull(r: Repo, b: { title?: unknown; text?: unknown; into?: unknown; from: string }) {
    const t = title(b.title), text = body(b.text, true);
    if (!b.from) throw new GitHubError(400, 'This workspace is not on a branch. Switch to a branch first.');
    if (b.into !== undefined && b.into !== '' && (typeof b.into !== 'string' || !/^(?!-)[\w./-]{1,200}$/.test(b.into))) throw new GitHubError(400, 'That is not a branch name');
    const into = b.into || line((await this.call(this.at(r, '')))?.default_branch, 200);
    if (into === b.from) throw new GitHubError(400, `The workspace is on ${b.from}, which is the branch the changes would go into. Make a new branch, save your changes there and send it first.`);
    try {
      const p = await this.call(this.at(r, '/pulls'), { method: 'POST', body: { title: t, body: text, head: b.from, base: into } });
      return { number: GitHub.num(p?.number), into: into as string };
    } catch (e) {
      if ((e as GitHubError).status === 422) throw new GitHubError(422, `${(e as Error).message} The branch ${b.from} must have been sent to GitHub, with at least one saved version that ${into} does not have.`);
      throw e;
    }
  }
  /** Merges only what was looked at: when something was added to the pull request since, GitHub refuses. */
  async merge(r: Repo, n: unknown, b: { method?: unknown; sha?: unknown; into?: unknown }) {
    if (b.method !== 'merge' && b.method !== 'squash' && b.method !== 'rebase') throw new GitHubError(400, 'Choose how to merge: merge, squash or rebase');
    if (typeof b.sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(b.sha)) throw new GitHubError(400, 'Open the pull request again before merging it');
    // GitHub checks the version itself, but not the branch it goes into, which its author can change.
    if (typeof b.into !== 'string' || !b.into) throw new GitHubError(400, 'Open the pull request again before merging it');
    if (line((await this.call(this.at(r, `/pulls/${GitHub.num(n)}`)))?.base?.ref, 200) !== b.into) throw new GitHubError(409, 'This pull request goes into another branch now. Open it again before merging it.');
    const out = await this.call(this.at(r, `/pulls/${GitHub.num(n)}/merge`), { method: 'PUT', body: { merge_method: b.method, sha: b.sha } });
    if (out?.merged !== true) throw new GitHubError(409, 'GitHub did not merge it. Open it again to see why.');
    return { merged: true };
  }
}

const at = (v: unknown) => { const t = Date.parse(String(v ?? '')); return Number.isFinite(t) ? t : 0; };
const issue = (i: any): Issue => ({ number: Number(i?.number) || 0, title: line(i?.title), state: i?.state === 'closed' ? 'closed' : 'open', author: line(i?.user?.login, 100), comments: Number(i?.comments) || 0, updatedAt: at(i?.updated_at),
  labels: (Array.isArray(i?.labels) ? i.labels : []).slice(0, 10).map((l: any) => line(typeof l === 'string' ? l : l?.name, 50)).filter(Boolean) });
const pull = (p: any): Pull => ({ number: Number(p?.number) || 0, title: line(p?.title), state: p?.merged_at ? 'merged' : p?.state === 'closed' ? 'closed' : 'open', draft: p?.draft === true, author: line(p?.user?.login, 100), from: line(p?.head?.ref, 200), into: line(p?.base?.ref, 200), updatedAt: at(p?.updated_at) });
/** A title as it is sent: exactly what the owner is shown, on one line. */
export function title(v: unknown): string {
  if (typeof v !== 'string' || !line(v)) throw new GitHubError(400, 'A title is needed');
  if (v.length > MAX_TITLE) throw new GitHubError(400, `The title can be up to ${MAX_TITLE} characters long`);
  return line(v);
}
export function body(v: unknown, empty = false): string {
  if (empty && (v === undefined || v === '')) return '';
  if (typeof v !== 'string' || !v.trim()) throw new GitHubError(400, 'Write something first');
  if (v.length > MAX_BODY) throw new GitHubError(400, `The text can be up to ${MAX_BODY} characters long`);
  return clean(v);
}
