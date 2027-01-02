// The Control page of the owner's phone (../../ui/member/control.js). desk.ts says what the words in this list mean.
//
// Most of these answers hold more on the PC than a phone is told: addresses and command lines of models, what settings were before and after
// (also the mark of the PIN), and words of other people. So nearly all of them are cut to what the page shows, by naming what stays.
import fs from '../rooms/fs.ts';
import type http from 'node:http';
import path from 'node:path';
import type { Core } from '../core.ts';
import type { Brain } from '../brains/types.ts';
import type { Job } from '../jobs.ts';
import { SCREENS } from '../guards.ts';
import { plainChange } from '../safety.ts';
import type { KeptTalk, KeptTurn } from '../talks.ts';
import { asksHere, DeskError, NOT_FREE, Plain, type Allowed, type Asked } from './desk.ts';

const MB = 1024 * 1024, MOST_PICTURES = 60, MOST_TALKS = 200, MOST_TURNS = 200, MOST_LETTERS = 400_000, MOST_FOUND = 30;
const ID = /^[\w-]{1,64}$/;

/** Only these parts of a thing. What is added to it later on the PC does not come along by itself. */
const only = (x: any, ...names: string[]): any => Object.fromEntries(names.filter(n => x?.[n] !== undefined).map(n => [n, x[n]]));
const sees = (a: Asked, ws: unknown): boolean => { try { return !!a.phones.folder(ws); } catch { return false; } };
/** What a part of the core says about itself. */
const stateOf = (core: Core, name: string): any => { try { return core.installed.find(p => p.name === name)?.state?.(); } catch { return undefined; } };
const nameOf = (a: Asked, ws: string): string => a.core.workspaces.list().find(w => w.id === ws)?.name ?? '';

// ---------- models

const live = (core: Core, id: string): Job[] => [...core.jobs.live.values()].filter(j => j.brainId === id && !j.ranOn && !j.helperOf);
function models({ core }: Asked) {
  const g = core.governor.snapshot(), on = new Map(g.loaded.map(l => [l.brainId, l])), together = core.parts.together?.view(), keeps = new Map<string, any>((together?.models ?? []).map((m: any) => [m.id, m]));
  const measured = (b: Brain) => core.store.get<{ vram_mb: number }>('SELECT vram_mb FROM measured WHERE brain_id = ?', b.row.id)?.vram_mb;
  return {
    usual: core.store.getSetting<string>('channels.defaultBrain', ''), chosen: together?.chosen ?? [], open: core.governor.isOpen(),
    models: core.brains.list().map(b => {
      const v = core.brains.view(b, measured(b)), l = on.get(b.row.id), work = live(core, b.row.id), k = keeps.get(b.row.id);
      return { id: v.id, name: v.name, caps: only(v.caps, 'text', 'image', 'video', 'hears', 'sees'), place: v.place, pc: b.pool?.peerName ?? '', company: v.company ?? '', online: v.online === true, keyGone: v.keyGone === true,
        bytes: v.fileBytes ?? 0, needMb: v.usesLocalGpu ? k?.needMb ?? v.needMb : 0, state: l?.state ?? null, holdsMb: l?.vramMb ?? 0,
        canKeep: !!k, why: k?.why ?? '', work: work.map(j => j.id), others: work.filter(j => j.userId !== 'owner').length };
    }),
  };
}

// ---------- the list of models that can be downloaded

const download = (d: any) => only(d, 'key', 'id', 'name', 'state', 'totalBytes', 'doneBytes', 'keptBytes', 'perSecond', 'error', 'loose', 'brainId');
function shop(out: any, a: Asked) {
  const find = (a.query.get('find') ?? '').trim().toLowerCase().slice(0, 100), byId = new Map<string, any>(out.models.map((m: any) => [m.id, m]));
  const one = (m: any) => {
    const v = m.variants.find((x: any) => x.file === m.best) ?? m.variants[0];
    return { ...only(m, 'id', 'name', 'publisher', 'licence', 'terms', 'note', 'untried', 'kind', 'abliterated', 'readsPictures', 'hears', 'tasks'), ...only(v, 'file', 'usable', 'busy', 'experts', 'installed', 'words'), fit: v.fit, bytes: v.downloadBytes || v.sizeBytes };
  };
  const hits = find ? out.models.filter((m: any) => `${m.name} ${m.publisher}`.toLowerCase().includes(find)) : [];
  return { canFetch: out.canFetch, runMode: out.runMode, builtIn: out.hardware?.gpu?.builtIn === true, diskFreeMb: out.hardware?.diskFreeMb ?? 0, downloads: out.downloads.map(download),
    good: out.tasks.map(([id, name]: [string, string]) => ({ id, name, models: (out.recommended[id] ?? []).map((x: string) => byId.get(x)).filter(Boolean).map(one) })).filter((t: any) => t.models.length),
    ...(find ? { found: hits.slice(0, MOST_FOUND).map(one), more: Math.max(0, hits.length - MOST_FOUND) } : {}) };
}

// ---------- work that was cut off, and plans that wait

/** Work that is held, of the owner, in a workspace this phone may see. */
function held(a: Asked): Set<string> {
  const jobs = [...a.core.jobs.held.values()].filter(j => j.userId === 'owner' && sees(a, j.workspaceId)), flows: any[] = a.core.parts.flows?.held() ?? [], own = new Set<string>();
  for (const f of flows) if (sees(a, f.workspaceId) && f.workspaceId) own.add(f.id);
  for (const j of jobs) { const f = flows.find(x => x.jobId === j.id); if (f) own.delete(f.id); own.add(j.id); }
  return own;
}
const mine = (a: Asked) => { if (!held(a).has(a.ids[0])) throw new DeskError(404, 'That work is not waiting any more'); };
/** Work the phone itself asked for goes on as a phone's. Anything else goes on as asked for at the PC. */
function mayResume(a: Asked) {
  mine(a); const j = a.core.jobs.held.get(a.ids[0]), f = a.core.parts.flows?.held().find((x: any) => x.id === a.ids[0]);
  if (!(j && !j.flowId && !SCREENS.has(j.space)) && !asksHere(a.core, j?.workspaceId ?? f?.workspaceId)) throw new DeskError(403, NOT_FREE);
}
const file = (f: any) => only(f, 'path', 'change', 'was', 'state', 'why', 'lost', 'by', 'now', 'mine');
const task = (a: Asked) => (t: any) => ({ ...only(t, 'id', 'kind', 'goal', 'planText', 'startedAt', 'closedAt', 'sinceMore', 'model', 'trouble', 'choose', 'note', 'resuming'), folder: nameOf(a, t.workspaceId), write: a.phones.folder(t.workspaceId)?.write === true,
  plan: (t.plan ?? []).map((l: any) => only(l, 'what', 'done', 'skip')), files: t.files.map(file), since: t.since.map(file), ...(t.cut ? { cut: only(t.cut, 'title', 'what') } : {}) });

// ---------- conversations

const PLACES = ['try', 'home'];
async function talks(a: Asked) {
  const kept = a.core.parts.talks, find = (a.query.get('find') ?? '').slice(0, 200), all: any[] = []; if (!kept) return { keep: false, list: [], more: 0 };
  for (const place of PLACES) for (const t of await kept.list(place, { find })) all.push({ ...t, place });
  for (const w of a.core.workspaces.list()) if (sees(a, w.id)) for (const t of await kept.list(`ws:${w.id}`, { find, folder: w.path })) all.push({ ...t, place: 'ws', folder: w.name });
  const list = [...new Map(all.map(t => [t.id, t])).values()].sort((x, y) => y.at - x.at);
  return { keep: kept.on(), list: list.slice(0, MOST_TALKS), more: Math.max(0, list.length - MOST_TALKS) };
}
type Pair = { q: string; a: string; at?: number; job?: string; brain?: string; files?: string[]; made?: string[]; changed?: number; error?: string; state?: string };
/** Questions with their answers. Home may say several things after one question, and something without any. */
export function pairs(turns: KeptTurn[], text: (t: KeptTurn) => string = t => t.text): Pair[] {
  const out: Pair[] = [];
  for (const t of turns) {
    if (t.role === 'you') { out.push({ q: t.text, a: '', ...(t.at ? { at: t.at } : {}), ...(t.files?.length ? { files: t.files } : {}) }); continue; }
    let p = out[out.length - 1]; if (!p) { p = { q: '', a: '', ...(t.at ? { at: t.at } : {}) }; out.push(p); }
    p.a = [p.a, text(t)].filter(Boolean).join('\n\n');
    for (const k of ['job', 'brain', 'error', 'state'] as const) if (t[k]) p[k] = t[k];
    if (t.files?.length) p.made = [...p.made ?? [], ...t.files];
    if (t.changed?.length) p.changed = t.changed.length;
  }
  return out;
}
function talk(a: Asked) {
  const kept = a.core.parts.talks; if (!/^[\da-f]{12}$/.test(a.ids[0]) || !kept) throw new DeskError(404, 'That conversation is not there any more.');
  const t: KeptTalk = kept.get(a.ids[0]), ws = t.place.startsWith('ws:') ? a.core.workspaces.list().find(w => `ws:${w.id}` === t.place || (t.folder && w.path === t.folder)) : undefined;
  if (t.place.startsWith('ws:') && !(ws && sees(a, ws.id))) throw new DeskError(404, 'That conversation is not there any more.');
  // An answer may have ended after it was written down, and one that is still being written has more by now.
  const all = pairs(t.turns, x => (x.state === 'running' && x.job ? a.core.jobs.get(x.job)?.partial || x.text : x.text)), turns: Pair[] = []; let room = MOST_LETTERS;
  for (const p of all.slice(-MOST_TURNS).reverse()) {
    const j = p.job && p.state === 'running' ? a.core.jobs.get(p.job) : undefined; if (p.state === 'running' && !(j && !j.result)) p.state = j?.result === 'ok' ? 'done' : 'cut';
    room -= p.q.length + p.a.length; if (room < 0 && turns.length) break; turns.unshift(p);
  }
  return { id: t.id, name: t.name, at: t.at, place: ws ? 'ws' : t.place, folder: ws?.name ?? '', workspaceId: ws?.id ?? '', outside: t.outside ?? '', turns, before: all.length - turns.length };
}

// ---------- emails Atlas wrote. Only the drafts: no email of anybody else, no address list, no mailbox settings.

function drafts({ core }: Asked) {
  const mail = core.parts.email; if (!mail) return { drafts: [] };
  const boxes = new Map<string, string>(mail.list().map((x: any) => [x.id, x.address]));
  return { drafts: mail.view().drafts.map((d: any) => ({ ...only(d, 'id', 'at', 'to', 'cc', 'subject', 'text', 'print'), locked: d.locked || '', from: boxes.get(d.account) ?? '', notes: [...d.found?.must ?? [], ...d.found?.look ?? []] })).sort((x: any, y: any) => y.at - x.at) };
}

// ---------- pictures the owner had made. What was asked for is forgotten once a picture is finished, so there are no words with them.

function pictureOf(core: Core, id: string): string | null {
  if (!ID.test(id) || !core.store.get("SELECT 1 AS n FROM usage WHERE job_id = ? AND user_id = 'owner' AND kind = 'image' AND result = 'ok'", id)) return null;
  const at = core.jobs.get(id)?.pictureFile ?? path.join(core.paths.spaces, 'dashboard', 'pictures', `${id}.png`);
  return at.endsWith('.png') && fs.existsSync(at) ? at : null;
}
const needPicture = (a: Asked): string => { const f = pictureOf(a.core, a.ids[0]); if (!f) throw new DeskError(404, 'That picture is not there any more'); return f; };
function pictures({ core }: Asked) {
  const rows = core.store.all<{ id: string; at: number; brain: string }>("SELECT job_id AS id, at, brain_name AS brain FROM usage WHERE user_id = 'owner' AND kind = 'image' AND result = 'ok' ORDER BY at DESC LIMIT 400");
  return { pictures: rows.filter(r => pictureOf(core, r.id)).slice(0, MOST_PICTURES) };
}

// ---------- the first view

async function first(a: Asked) {
  const { core } = a, h = core.heat.view(), g = core.governor.lastReading;
  let diskFreeMb: number | null = null; for (const at of [core.paths.models, core.paths.root]) try { const s = fs.statfsSync(at); diskFreeMb = Math.floor(Number(s.bavail) * Number(s.bsize) / MB); break; } catch { /* not there yet, or this disk does not say */ }
  const check = core.parts.selfCheck?.view(), up = stateOf(core, 'updates');
  return {
    card: g && g.kind !== 'system' ? { name: g.name, usedMb: g.usedMb, totalMb: g.totalMb, otherMb: Math.max(0, g.usedMb - core.governor.snapshot().loaded.reduce((n, l) => n + l.vramMb, 0)) } : null,
    heat: { gpu: only(h.gpu, 'c', 'level'), cpu: only(h.cpu, 'c', 'level') }, diskFreeMb, models: core.brains.list().length,
    cut: held(a).size, plans: (await myFlows(a)).filter(f => f.state === 'waiting').length, drafts: stateOf(core, 'email')?.drafts ?? 0, check: check?.report ? { at: check.report.at, found: check.report.changed.length + check.report.trouble.length } : null,
    update: up ? only(up, 'version', 'found', 'ready', 'doing', 'percent') : null,
  };
}

// ---------- new versions

/** What goes wrong may name a folder of this PC, and the line to type holds one. */
const updates = (v: any) => ({ ...only(v, 'version', 'kind', 'found', 'megabytes', 'ready', 'doing', 'percent', 'lookedAt', 'notes', 'daily'), problem: v.problem ? String(v.problem).replace(/(^|\s)(?:[A-Za-z]:\\|\/)\S+/g, '$1...').slice(0, 400) : null });
function mayInstall({ core }: Asked) {
  const kind = core.parts.updates?.kind;
  if (kind === 'deb') throw new DeskError(403, 'Your PC asks for its own password before it installs this, so that can only be done on the PC.');
  // The desktop app then asks on the PC's own screen whether it may close, and waits for somebody to press a button there.
  if ([...core.jobs.live.values()].some(j => j.state === 'running') || (stateOf(core, 'terminal')?.running ?? 0) > 0) throw new DeskError(409, 'Atlas is working right now. Wait until it is finished, or stop it first. Otherwise your PC asks on its own screen, and nobody may be there.');
}

const flow = (a: Asked) => (f: any) => ({ ...only(f, 'id', 'kind', 'goal', 'state', 'plan', 'createdAt'), folder: nameOf(a, f.workspaceId), steps: f.steps.map((s: any) => only(s, 'id', 'title', 'state', 'note')) });
/** Work in steps, in the workspaces this phone may see. One anywhere else is the same as none. */
async function myFlows(a: Asked): Promise<any[]> {
  const { out } = await a.core.local!('GET', new URL('http://127.0.0.1/api/flows'), {} as http.IncomingMessage, {} as http.ServerResponse);
  return ((out as any)?.flows ?? []).filter((f: any) => sees(a, f.workspaceId));
}
async function myFlow(a: Asked) {
  const f = (await myFlows(a)).find(x => x.id === a.ids[0]); if (!f) throw new DeskError(404, 'That is not there any more. Start it again.');
  return f;
}
const used = (rows: any[]) => rows.map(r => only(r, 'bucket', 'key', 'jobs', 'pictures', 'runMs', 'failed', 'stopped'));

export const controlDesk: Allowed[] = [
  { ask: 'GET /control', own: first },

  // Models. Their files, addresses, command lines and keys stay on the PC; a phone gives neither a new one nor another address.
  { ask: 'GET /models', own: models },
  // Which one answers when nobody chose one, in chat and for Home. The same check and the same setting as on the PC. '': Atlas chooses.
  { ask: 'POST /models/usual', pin: true, own(a) {
    const id = a.body?.id; if (id !== '' && !(typeof id === 'string' && a.core.brains.get(id)?.caps.text)) throw new DeskError(400, 'Choose a brain that writes answers, or none');
    a.core.store.setSetting('channels.defaultBrain', id); return { usual: id };
  } },
  { ask: 'POST /brains/<id>/unload', seen: o => only(o, 'unloaded') },
  // Which models stay on the card. This only loads and unloads what is on the PC already.
  { ask: 'POST /together', seen: o => only(o, 'chosen') },
  { ask: 'GET /catalog', seen: shop },
  { ask: 'POST /catalog/download', seen: download },
  { ask: 'POST /catalog/cancel' },
  // Takes a line off the list of downloads, and deletes what an unfinished one left. No file that a model uses is ever touched.
  { ask: 'POST /catalog/clear' },
  { ask: 'POST /catalog/discard', seen: o => only(o, 'freedBytes') },

  { ask: 'GET /gpu/programs', seen: o => ({ ...only(o, 'known', 'own'), programs: o.programs.map((p: any) => only(p, 'name', 'mb', 'count')) }) },
  { ask: 'GET /heat' },
  // Nobody is beside the PC: the automatic stop guards it, so a phone may set its level but not switch it off.
  { ask: 'POST /heat', check(a) { for (const w of ['gpu', 'cpu'] as const) if (a.body?.[w]?.auto === false && a.core.heat.limits()[w].auto) throw new DeskError(403, 'The automatic stop can only be turned off on the PC'); } },

  { ask: 'POST /queue/clear' },
  { ask: 'GET /tasks', seen: (o, a) => { const own = held(a); return { tasks: o.tasks.filter((t: any) => own.has(t.id)).map(task(a)) }; } },
  { ask: 'GET /tasks/<id>/preview', check: mine, seen: o => ({ ...only(o, 'commands', 'write'), files: o.files.map(file) }) },
  { ask: 'POST /tasks/<id>/resume', check: mayResume, seen: o => only(o, 'model', 'asking') },
  { ask: 'POST /tasks/<id>/restore', check: mine, seen: o => ({ undone: o.undone?.length ?? 0, left: (o.left ?? []).map(file), ...only(o, 'note') }) },
  { ask: 'POST /tasks/<id>/leave', check: mine },
  // Plans that wait for a go. What the work then does is asked about as always.
  { ask: 'GET /flows', seen: (o, a) => ({ flows: o.flows.filter((f: any) => sees(a, f.workspaceId)).map(flow(a)) }) },
  ...['go', 'again', 'stop'].map((does): Allowed => ({ ask: `POST /flows/<id>/${does}`, async check(a) { const f = await myFlow(a); if (does !== 'stop' && !asksHere(a.core, f.workspaceId)) throw new DeskError(403, NOT_FREE); delete a.body?.live; }, seen: (o, a) => flow(a)(o) })),

  { ask: 'GET /talks', own: talks },
  { ask: 'GET /talks/<id>', own: talk },

  { ask: 'GET /drafts', own: drafts },
  // An email goes out only as it was shown (print), only to addresses the owner trusts already, and from a phone only where a PIN guards it.
  { ask: 'POST /email/drafts/<n>/send', pin: true, check(a) { if (!a.core.safety.pinSet()) throw new DeskError(403, 'Do this on the PC, or set a PIN there first. Then it can be done from this phone too.'); }, seen: o => only(o, 'copy') },
  { ask: 'POST /email/drafts/<n>/hand-over', seen: o => only(o, 'folder') },

  { ask: 'GET /pictures', own: pictures },
  { ask: 'GET /pictures/<id>', own: a => new Plain('image/png', fs.readFileSync(needPicture(a))) },
  { ask: 'POST /pictures/<id>/keep', check: a => { needPicture(a); }, seen: o => only(o, 'already') },

  // Why something failed can hold words of whoever asked, so it is told for the owner's own work only.
  // Looking for a word would tell whether it is in there, so a phone cannot.
  { ask: 'GET /activity', check: a => { a.query.delete('find'); }, seen(o, { core }) {
    const rows: any[] = Array.isArray(o) ? o : o.rows, ids = rows.map(r => String(r.jobId)), own = new Set(ids.length ? core.store.all<{ id: string }>(`SELECT job_id AS id FROM usage WHERE user_id = 'owner' AND job_id IN (${ids.map(() => '?').join(',')})`, ...ids).map(r => r.id) : []);
    return { rows: rows.map(r => ({ ...only(r, 'jobId', 'at', 'kind', 'brain', 'runMs', 'result'), who: own.has(r.jobId) ? '' : r.who, detail: own.has(r.jobId) ? r.detail : '' })), total: Array.isArray(o) ? rows.length : o.total };
  } },
  // What a setting was before and after stays on the PC: there are addresses in it, and the mark of the PIN.
  { ask: 'GET /changes', seen: o => ({ changes: o.map((c: any) => ({ id: c.id, at: c.at, who: c.who, what: plainChange(c.what) })).filter((c: any) => c.what) }) },
  { ask: 'GET /usage', seen: o => ({ ...only(o, 'by', 'days', 'unit'), rows: used(o.rows), totals: used(o.totals) }) },

  { ask: 'GET /updates', seen: updates },
  { ask: 'POST /updates/look', seen: updates },
  { ask: 'POST /updates/download', seen: updates },
  { ask: 'POST /updates/stop', seen: updates },
  { ask: 'POST /updates/daily', seen: updates },
  { ask: 'POST /updates/install', check: mayInstall, seen: updates },
  // Whether Atlas starts by itself after the PC was off. Which folders a background service cannot reach is not told.
  { ask: 'GET /startup', seen: o => only(o, 'atSignIn', 'can', 'why') },
  { ask: 'POST /startup', seen: o => only(o, 'atSignIn', 'can', 'why') },
  // Saying "that was me" to what it found stays on the PC.
  { ask: 'GET /self-check' },
  { ask: 'POST /self-check/run' },
];
