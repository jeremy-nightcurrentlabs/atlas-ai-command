// A small model at work in a workspace: which tools it is told about, and the files of its request, whole, before its first step.
// Which models are small: ../strength.ts. What they are told, and why: ../small.ts.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Job } from '../jobs.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { ToolCtx, ToolDef } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { briefOf, readmeFor } from '../brief.ts';
import { codeFor, score } from '../relevant.ts';
import { isTest } from '../codemap.ts';
import { aboutPage, aboutPictures, fewTools } from '../small.ts';
import { Workspaces } from '../workspace.ts';
import { asked } from './first-look.ts';

const MOST_NOTES = 2500, MOST_README = 1500, MOST_FILES = 6, MOST_LETTERS = 24_000, HEAD = 12;
/** Made by a program, or never worth reading whole. */
const DULL = /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|cargo\.lock)$|\.(?:min\.(?:js|css)|map|svg|lock|log)$/i;

function install({ core }: PartDeps) {
  const ws = core.workspaces, request = (job: Job) => asked((job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '');
  /** Files that may be shown, none that is private or behind a link. */
  const files = (id: string) => { try { return ws.findFiles(id, '**/*').files.filter(f => !f.sensitive && !Workspaces.inGit(f.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length || (a.path < b.path ? -1 : 1)); } catch { return []; } };
  const text = (id: string, p: string): string | null => {
    try { const real = fs.realpathSync.native(ws.resolve(ws.get(id), p)); if (Workspaces.describe(path.basename(real), 0).sensitive) return null; const f: any = ws.read(id, p); return f.kind === 'text' && !f.sensitive ? String(f.text).replace(/\r\n/g, '\n') : null; } catch { return null; }
  };

  core.parts.small = {
    pick(job: Job, all: ToolDef[], memory: number, about: string) {
      const { words, open } = request(job), id = job.workspaceId!, html = (f: string) => /\.html?$/i.test(f);
      const page = aboutPage(words) || html(open) || !!job.touchedAny?.some(html) || (() => { try { return (ws.tree(id, '').entries as { path: string }[]).some(e => html(e.path)); } catch { return false; } })();
      // What Atlas says itself, in its instructions and on the way. What files say does not count.
      const own = (job.messages ?? []).filter(m => m.own && m.role === 'user').slice(-4).map(m => m.content), said = [about.replace(/<(file_text|project_\w+|sheet|code)\b[^>]*>[\s\S]*?<\/\1>/g, ''), ...own].join('\n');
      return { tools: fewTools(all, { page, pictures: aboutPictures(words), said, opened: job.opened, plan: !!job.plan }, memory, job.toolShare), left: [] };
    },
    /** What is in the workspace, in place of the longer words of brief.ts. */
    brief: (job: Job, share: number) => briefOf(ws, job.workspaceId!, Math.min(share, MOST_NOTES), false, files(job.workspaceId!).map(f => f.path)),
    /** The files the request names, and those that fit it best, whole. share: letters. */
    async files(job: Job, ctx: ToolCtx, share: number): Promise<string> {
      if (core.tools.wouldAsk('read_file', ctx) || share < 1000) return '';
      const id = job.workspaceId!, w = ws.list().find(x => x.id === id && x.exists), there = files(id); if (!w || w.wide || !there.length) return '';
      const { words, open } = request(job), m = await core.parts.codeMap?.map(id, ctx.signal) ?? null, all = there.filter(f => f.path !== open && !DULL.test(f.path) && !f.path.startsWith('.'));
      const said = (words.match(/[\w@./\\-]*\w\.\w{1,8}\b/g) ?? []).map(s => s.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase());
      const named = all.filter(f => said.some(s => f.path.toLowerCase() === s || f.path.toLowerCase().endsWith(`/${s}`))).slice(0, MOST_FILES).map(f => f.path);
      const rows = m ? score(m, w.path, words, open) : [], fits = rows.length && rows[0].own >= 2 && (rows[0].words.size >= 2 || rows[0].named.length || rows[0].own >= 8) ? rows.filter(x => x.score >= rows[0].score * 0.3).slice(0, MOST_FILES).map(x => x.f) : [];
      let room = Math.min(MOST_LETTERS, Math.floor(share * 2.5)); const out: string[] = [], whole: string[] = [], part: string[] = [];
      // So small a project is shown as it is: then there is nothing to look for.
      const few = all.length <= MOST_FILES && all.reduce((n, f) => n + f.size, 0) <= room / 2 ? all.map(f => f.path) : [];
      const readme = readmeFor(w.path, { near: fits.find(f => !isTest(f)), open, request: words, most: Math.min(MOST_README, Math.floor(share * 0.3)) });
      for (const p of [...new Set([...named, ...fits, ...few])]) {
        if (whole.length >= MOST_FILES) break; if (readme && /(?:^|\/)readme\.\w+$/i.test(p)) continue;
        const t = text(id, p); if (t === null || !t.trim()) continue;
        const put = (s: string, note = '') => { out.push(`<file_text path="${p.replace(/["<>\p{Cc}]/gu, ' ')}"${note}>\n${s.replace(/<(\/?file_text)/gi, '< $1').replace(/\n$/, '')}\n</file_text>`); room -= s.length + 60; };
        if (t.length + 60 <= room) { put(t); whole.push(p); }
        // A long file of data that was named: its beginning shows what it looks like.
        else if (named.includes(p) && room > 1200) { const l = t.split('\n'); put(l.slice(0, HEAD).map(x => x.slice(0, 200)).join('\n').slice(0, 1000), ` only="the first ${Math.min(HEAD, l.length)} of ${l.length} lines"`); part.push(p); }
        else part.push(p);
      }
      // The best place may be in a file that is too long to be shown whole: then its lines are, as every model gets them.
      const more = m && fits.length && !whole.includes(fits[0]) && room > 1500 ? codeFor(m, rows, words, Math.min(room, 5000)) : '';
      if (whole.length + part.length) aiLog(job.id, 'gave the files of the request', { whole: whole.length, notWhole: part.length, letters: out.reduce((n, s) => n + s.length, 0) });
      return [readme, out.length ? `Files that fit this request, as they were before your first change.${whole.length ? ' You need not read them again.' : ''}\n${out.join('\n')}` : '', more].filter(Boolean).join('\n\n');
    },
  };
}

export const part: Part = { name: 'small', install };
