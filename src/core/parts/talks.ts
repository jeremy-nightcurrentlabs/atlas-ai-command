// The owner's own conversations on the screens: kept, found again, gone on with, renamed and deleted. What is written and where is in
// ../talks.ts. Home writes its own (parts/home.ts); Try it and the Workspace send theirs, and an answer that ends while no screen is open is
// filled in here. Only the screens of this PC reach these routes, never the door for other people.
import path from 'node:path';
import type { Job } from '../jobs.ts';
import { log } from '../log.ts';
import type { Part, PartDeps } from '../parts.ts';
import { Talks, wider, type KeptTalk, type KeptTurn } from '../talks.ts';

const live = new Set<Talks>();

function install(d: PartDeps) {
  const { core, routes, readJson, pin, fail, changed } = d;
  const on = () => core.store.getSetting('talks.keep', true) !== false;
  const talks = new Talks({ dir: path.join(core.paths.spaces, 'conversations'), on });
  live.add(talks); core.parts.talks = talks; core.safety.talks = () => ({ on: on(), count: talks.count() + talks.unreadable() });
  // What was read for a deleted conversation goes too. Which answers were its own is not looked up: a model reads a page again.
  talks.onGone(ids => { core.jobs.readings.clear(); d.send('talks', { gone: ids }); });

  /** A screen, or a workspace that is there, with its folder. */
  const placeOf = (v: unknown, home = true): { place: string; folder?: string } => {
    if (v === 'try' || (home && v === 'home')) return { place: v };
    const id = typeof v === 'string' && v.startsWith('ws:') ? v.slice(3) : '', w = id ? core.workspaces.list().find(x => x.id === id) : undefined;
    if (!w) throw fail(400, 'Which screen?'); return { place: `ws:${id}`, folder: w.path };
  };

  /** What became of an answer that was still being written when it was kept. null: it is still being written. */
  const ended = (t: KeptTurn): KeptTurn | null => {
    const j = t.job ? core.jobs.get(t.job) : undefined;
    if (!j) return { ...t, state: 'cut' };
    return j.result ? filled(t, j) : null;
  };
  const filled = (t: KeptTurn, j: Job): KeptTurn => ({ ...t, text: j.partial || t.text, state: j.result === 'ok' ? 'done' : j.result!, ...(j.brainName ? { brain: j.brainName } : {}), ...(j.ranOn ? { ranOn: j.ranOn } : {}),
    ...(j.result === 'failed' ? { error: j.detail || 'The brain could not answer.' } : {}), files: core.handed.list(j.id, 'owner').map(f => f.name),
    ...(j.workspaceId ? { changed: core.answers.changes(j.id, j.workspaceId) } : {}) });
  const waits = (t: KeptTurn) => t.role === 'atlas' && t.state === 'running' && !t.flow;

  /** A conversation for a screen: with what ended meanwhile, and whether the changes of an answer can still be undone. */
  const shown = (t: KeptTalk, place: string) => {
    const ws = place.startsWith('ws:') ? place.slice(3) : '';
    return { id: t.id, name: t.name, at: t.at, outside: t.outside ?? '', turns: t.turns.map(x => { const now = waits(x) ? ended(x) ?? x : x; return ws && now.job ? { ...now, canUndo: core.answers.stands(now.job, ws).steps } : now; }) };
  };

  const ID = '([0-9a-f]{12})';
  Object.assign(routes, {
    'GET /api/talks': async (_q: any, _r: unknown, url: URL) => {
      const at = placeOf(url.searchParams.get('place')), find = url.searchParams.get('find') ?? ''; if (find.length > 200) throw fail(400, 'That is too long.');
      return { keep: on(), list: await talks.list(at.place, { find, folder: at.folder }), unread: talks.unreadable(), current: talks.current(at.place) };
    },
    /** The conversation that was open in this place, for a screen that has just been opened. */
    'GET /api/talks/now': (_q: any, _r: unknown, url: URL) => { const { place } = placeOf(url.searchParams.get('place'), false), id = on() ? talks.current(place) : ''; return { keep: on(), talk: id ? shown(talks.get(id), place) : null }; },
    /** Another one is open now, or with no id a new one begins. */
    'POST /api/talks/now': async (req: any) => {
      const b = await readJson(req), { place, folder } = placeOf(b?.place, false); if (!b.id) { talks.open(place, ''); return { talk: null }; }
      const t = talks.get(String(b.id)); if (t.place !== place && !(folder && t.folder === folder)) throw fail(404, 'That conversation is not there any more.');
      talks.open(place, t.id); return { talk: shown(t, place) };
    },
    [`PUT /api/talks/${ID}`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      const b = await readJson(req), at = placeOf(b?.place, false); if (!Number.isInteger(b.from)) throw fail(400, 'That is not a part of a conversation.');
      if (b.had !== undefined && !Number.isInteger(b.had)) throw fail(400, 'That is not a part of a conversation.');
      // What the window says can only add to what is known here of its answers.
      const said = b.outside === 'given' || b.outside === 'read' ? b.outside : '', read = Array.isArray(b.turns) && b.turns.some((t: any) => core.jobs.get(String(t?.job ?? ''))?.heard);
      const kept = talks.put(m[1], at.place, b.turns, { from: b.from, had: b.had, folder: at.folder, outside: wider(said, read ? 'read' : '') });
      // It may have ended while this was on its way.
      if (kept) for (let i = 0; i < 20 && talks.change(m[1], t => waits(t) && !!core.jobs.get(t.job ?? '')?.result, ended); i++);
      return { kept };
    },
    [`PATCH /api/talks/${ID}`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); talks.rename(m[1], (await readJson(req))?.name); return { name: talks.get(m[1]).name }; },
    [`DELETE /api/talks/${ID}`]: (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); talks.remove(m[1]); return { ok: true }; },
    [`POST /api/talks/${ID}/undo`]: (_q: any, _r: unknown, _u: URL, m: RegExpMatchArray) => ({ current: talks.restore(m[1]) }),
    'POST /api/talks/delete-all': (req: any) => { pin(req); const deleted = talks.clear(); core.store.logChange('owner', `all conversations deleted (${deleted})`, null, null); return { deleted }; },
    'POST /api/talks/keep': async (req: any) => { pin(req); const b = await readJson(req); if (typeof b?.on !== 'boolean') throw fail(400, 'Yes or no is needed.'); core.store.setSetting('talks.keep', b.on); changed(); return { keep: on(), count: talks.count() + talks.unreadable() }; },
  });

  // Nobody may be looking when an answer ends. Only the owner's own, and only where the question is kept already.
  core.jobs.on('finished', (job: Job) => {
    if (job.userId !== 'owner' || job.kind !== 'text' || job.helperOf || (job.space !== 'dashboard' && job.space !== 'workspace')) return;
    try { const id = talks.current(job.space === 'dashboard' ? 'try' : `ws:${job.workspaceId}`); if (id) { talks.change(id, t => waits(t) && t.job === job.id, t => filled(t, job)); if (job.heard) talks.mark(id, 'read'); } }
    catch (e) { log('talks', 'an answer could not be added to its conversation: ' + (e as Error).message); }
  });
}

export const part: Part = { name: 'talks', install, stop() { for (const t of live) t.stop(); live.clear(); } };
