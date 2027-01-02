// Real pictures for a project in the Workspace. The coding model describes each picture it needs, and Atlas has them made by a picture
// model, puts them into the project and gives the work back.
//
//   - On one graphics card the two models take turns, and loading one takes a while. So all pictures of a request are asked for in one go,
//     and the coding model gives its turn away once.
//   - Without a picture model the person is asked in the conversation whether to get one. After a no, drawn pictures are fine.
//   - Nobody real is made up: for a real person there is a plain picture that keeps the place, and the person puts a photo there.
//   - What was made is remembered for each workspace, so that the person can look at it and have one made anew, in other words.
//     Each earlier version is under "Kept versions". The descriptions stay in Atlas's own folder and never go into the project.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Brain } from '../brains/types.ts';
import { mayPick } from '../brains/types.ts';
import type { Job } from '../jobs.ts';
import { aiLog, log } from '../log.ts';
import type { Part, PartDeps } from '../parts.ts';
import { writeFileAtomic } from '../paths.ts';
import { MOST, haltWords, isOpen, isPng, middle, greyPlace, photoPlace, pickPainter, promptOf, timeFor, wantsFrom, type Item, type Made, type Painter, type Phase, type Want } from '../project-pictures.ts';
import { OFFER_YES, WHY, offerSaid, planSaid } from '../project-pictures-said.ts';
import type { ToolCtx } from '../tools/types.ts';
import { Workspaces } from '../workspace.ts';

/** Pictures that are being made together. answer: the answer that waits for them. writer: the model that waits, when it has to make room. until: when it is likely to be over. */
type Batch = { id: string; ws: string; answer?: string; phase: Phase; model: string; writer?: string; items: Item[]; startedAt: number; until?: number; download?: { done: number; total: number }; why?: string };
type Running = { view: Batch; stop: AbortController };
type Offer = { id: string; file: string; name: string; bytes: number; licence: string };

const MOST_KEPT = 300,
  MOST_IN_ANSWER = 40,
  MOST_BATCHES = 20,
  MOST_PHOTO = 20 * 1024 * 1024;
const BUSY = new Set(['waiting', 'downloading', 'checking']);
/** How long a picture model takes to load where that was never measured. */
const LOAD_MS = 20_000;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
const DRAW =
  'Draw simple pictures yourself as SVG files instead, which is fine here, and do not ask for this again in this answer. Do not draw somebody real: leave a clearly marked place for their own photo. Say in your answer that the pictures are drawn.';

function install(d: PartDeps) {
  const { core, routes, readJson, pin, fail, send } = d,
    { brains, catalog, governor, jobs, store, tools, workspaces } = core;
  const dir = path.join(core.paths.root, 'project-pictures');
  const batches = new Map<string, Running>(),
    declined = new Set<string>();
  jobs.on('finished', (job: Job) => declined.delete(job.id));

  // ---------- what was made, for each workspace

  const fileOf = (ws: string) => path.join(dir, `${ws}.json`);
  const load = (ws: string): Made[] => {
    if (!/^[\w-]+$/.test(ws)) return [];
    try {
      const l = JSON.parse(fs.readFileSync(fileOf(ws), 'utf8'));
      return Array.isArray(l) ? l : [];
    } catch {
      return [];
    }
  };
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const remember = (ws: string, made: Made) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      writeFileAtomic(fileOf(ws), JSON.stringify([...load(ws).filter(m => !same(m.path, made.path)), made].slice(-MOST_KEPT)));
    } catch (error) {
      log('pictures', `what was made could not be written down: ${(error as Error).message}`);
    }
  };
  /** What belongs to one version of a picture, and so goes back with it. */
  const about = ({ shows, people, model, seed, photo, own, due }: Made): Made['was'] => ({ shows, people, model, seed, photo, own, due });
  // A workspace that was taken out of Atlas takes its descriptions along.
  try {
    const there = new Set(workspaces.list().map(w => `${w.id}.json`));
    for (const n of fs.readdirSync(dir)) if (!there.has(n)) fs.rmSync(path.join(dir, n), { force: true });
  } catch {
    /* nothing was made yet */
  }
  const fullOf = (ws: string, p: string) => {
    try {
      const full = workspaces.resolve(workspaces.get(ws), p);
      return fs.existsSync(full) ? full : '';
    } catch {
      return '';
    }
  };

  // ---------- the picture models that are here

  const entryOf = (b: Brain) => {
    const source = String(b.row.config.source ?? '');
    return source.startsWith('hf:') ? catalog.known().find(e => source.startsWith(`hf:${e.id}/`)) : undefined;
  };
  const painters = (): (Painter & { brain: Brain })[] =>
    brains
      .list()
      .filter(b => b.caps.image && !b.pool && mayPick(b) && core.people.mayUse('owner', b))
      .map(brain => {
        const e = entryOf(brain);
        return { id: brain.row.id, name: brain.row.name, open: isOpen(e?.licence), terms: e?.terms, tried: !!e && !e.untried, brain };
      });
  const painter = (id?: string) => pickPainter(painters(), id ?? store.getSetting('pictures.brain', ''));
  const eachMs = (id: string) => middle(store.all<{ ms: number }>("SELECT run_ms AS ms FROM usage WHERE kind = 'image' AND result = 'ok' AND brain_id = ? ORDER BY at DESC LIMIT 7", id).map(r => r.ms));
  /** Does the model that asks have to make room on the card? */
  const swaps = (writer: Brain | undefined, p: Brain): boolean => {
    if (!writer?.managed || !writer.usesLocalGpu || !p.usesLocalGpu) return false;
    const held = governor.snapshot().loaded.find(l => l.brainId === writer.row.id),
      card = governor.lastReading;
    return !card || p.needMb() + (held?.vramMb ?? writer.needMb()) + governor.opts.marginMb > card.totalMb;
  };
  const loadMs = (id: string) => (governor.snapshotLease(id) ? 0 : (governor.loadTimes.get(id) ?? LOAD_MS));
  const likely = (n: number, p: Brain, writer?: Brain) => timeFor(n, eachMs(p.row.id), loadMs(p.row.id), writer ? (governor.loadTimes.get(writer.row.id) ?? LOAD_MS) : 0);

  /** The one to offer where there is none: open to everybody, tried on a real card, and it suits this PC. */
  const suggestion = async (): Promise<Offer | null> => {
    const l = await catalog.list();
    if (!l.canFetch) return null;
    const fits = l.recommended.pictures
      .concat(l.models.filter(m => m.kind === 'picture').map(m => m.id))
      .map(id => l.models.find(m => m.id === id)!)
      .filter(m => m.kind === 'picture' && isOpen(m.licence) && (m.fit === 'great' || m.fit === 'ok'));
    const m = fits.find(x => !x.untried) ?? fits[0],
      v = m?.variants.find(x => x.file === m.best);
    return m && v ? { id: m.id, file: v.file, name: m.name, bytes: v.downloadBytes, licence: m.licence } : null;
  };

  // ---------- telling the screens

  const told = new Map<string, number>();
  const tell = (r: Running, now = true) => {
    const last = told.get(r.view.id) ?? 0;
    if (!now && Date.now() - last < 300) return;
    told.set(r.view.id, Date.now());
    send('pictures', r.view);
  };
  const begin = (view: Omit<Batch, 'id' | 'startedAt'>): Running => {
    const r: Running = { view: { ...view, id: crypto.randomUUID(), startedAt: Date.now() }, stop: new AbortController() };
    batches.set(r.view.id, r);
    for (const [id, old] of batches) {
      if (batches.size <= MOST_BATCHES) break;
      if (over(old.view)) {
        batches.delete(id);
        told.delete(id);
      }
    }
    return r;
  };
  const over = (b: Batch) => b.phase === 'done' || b.phase === 'stopped' || b.phase === 'failed';
  const ended = (r: Running, phase: Phase, why?: string) => {
    Object.assign(r.view, { phase, why, until: undefined });
    for (const i of r.view.items) if (i.state === 'waiting' || i.state === 'making') Object.assign(i, { state: 'failed', why: why ?? WHY.stopped });
    tell(r);
  };

  // ---------- making them

  const save = (r: Running, item: Item, bytes: Buffer, more: Partial<Made>, of?: Job) => {
    const w = r.view.ws,
      out = workspaces.writePicture(w, item.path, bytes);
    core.answers.wrote(r.view.answer, w, out);
    item.path = out.path;
    item.at = Date.now();
    const { path: p, shows, style, place, people, width, height } = item,
      had = load(w).find(x => same(x.path, p));
    remember(w, { was: had && about(had), path: p, shows, style, place, people, width, height, at: item.at, answer: r.view.answer, kept: out.kept, ...more });
    if (of) jobs.touched(of, [p]);
  };

  /** Has the waiting pictures made, one after the other in one go, so that the model is loaded once. Ends when all have ended or the signal says so. */
  const paint = async (r: Running, p: Painter & { brain: Brain }, signal: AbortSignal, of?: Job, back = 0): Promise<void> => {
    const items = new Map<string, Item>(),
      b = r.view;
    b.model = p.name;
    b.phase = 'load';
    const began = Date.now(),
      took: number[] = [];
    const reckon = () => {
      const each = middle(took) ?? eachMs(p.id),
        left = b.items.filter(i => i.state === 'waiting' || i.state === 'making').length;
      b.until = each === undefined ? undefined : Date.now() + timeFor(left, each, b.phase === 'load' ? loadMs(p.id) : 0, back)!;
    };
    reckon();
    tell(r);
    await new Promise<void>(resolve => {
      const onJob = (j: Job) => {
        const item = items.get(j.id);
        if (!item || j.result || j.state !== 'running') return;
        const first = item.state !== 'making';
        if (first) {
          item.state = 'making';
          b.phase = 'make';
          reckon();
        }
        if (j.progress?.total) Object.assign(item, { step: j.progress.done, of: j.progress.total });
        tell(r, first);
      };
      const onEnd = (j: Job) => {
        const item = items.get(j.id);
        if (!item) return;
        items.delete(j.id);
        delete item.step;
        delete item.of;
        if (j.result === 'ok' && j.pictureFile) {
          try {
            isThere(b.ws, item.path);
            save(r, item, fs.readFileSync(j.pictureFile), { seed: j.image?.seed, model: p.name }, of);
            item.state = 'done';
            took.push(j.runMs);
          } catch (error) {
            Object.assign(item, { state: 'failed', why: (error as Error).message });
          }
        } else Object.assign(item, { state: 'failed', why: j.result === 'stopped' ? WHY.stopped : j.detail || WHY.not });
        reckon();
        tell(r);
        settle();
      };
      const halt = () => {
        for (const id of [...items.keys()]) void jobs.stopJob(id);
      };
      let asked = false;
      const settle = () => {
        if (!asked || items.size > 0) return;
        jobs.off('job', onJob);
        jobs.off('finished', onEnd);
        signal.removeEventListener('abort', halt);
        resolve();
      };
      jobs.on('job', onJob);
      jobs.on('finished', onEnd);
      for (const item of b.items) {
        if (item.state !== 'waiting' || signal.aborted) continue;
        try {
          const j = jobs.submitImage({ userId: 'owner', space: 'workspace', brainId: p.id, prompt: promptOf(item), width: item.width, height: item.height, of: { id: of?.id ?? b.id } });
          items.set(j.id, item);
        } catch (error) {
          Object.assign(item, { state: 'failed', why: (error as Error).message });
        }
      }
      asked = true;
      signal.addEventListener('abort', halt);
      if (signal.aborted) halt();
      settle();
    });
    aiLog(of?.id ?? b.id, 'pictures for a project', { asked: b.items.length, made: b.items.filter(i => i.state === 'done').length, ms: Date.now() - began });
  };

  /** Waits for a download that puts a picture model here. Stopping the work does not stop the download. */
  const fetched = async (r: Running, key: string, signal: AbortSignal): Promise<Painter & { brain: Brain }> => {
    r.view.phase = 'download';
    for (;;) {
      if (signal.aborted) throw new Error('Stopped.');
      const x = catalog.downloads().find(l => l.key === key);
      if (!x || x.state === 'failed' || x.state === 'cancelled') throw new Error(x?.error ?? 'the download was stopped');
      if (x.state === 'done') {
        const p = painters().find(l => l.id === x.brainId);
        if (!p) throw new Error('the picture model could not be added');
        return p;
      }
      r.view.download = { done: x.doneBytes, total: x.totalBytes };
      tell(r, false);
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  };

  /** For real people: a plain picture, until the person puts a photo there. */
  const keepPlaces = (r: Running, of?: Job) => {
    for (const i of r.view.items.filter(x => x.state === 'waiting' && x.people === 'real')) {
      try {
        save(r, i, photoPlace(i.width, i.height), { photo: true }, of);
        i.state = 'photo';
      } catch (error) {
        Object.assign(i, { state: 'failed', why: (error as Error).message });
      }
    }
  };

  // ---------- the person stopped the pictures, and the work goes on

  /** The answer, also when it has ended. */
  const answerJob = (id?: string) => (id ? jobs.get(id) : undefined);
  /**
   * A plain grey picture stands at each place, so that the pages are whole and nobody takes them for broken. What was there before stays.
   * The answer remembers it: nothing else may take their place (jobs.unmade), and its report names them.
   */
  const halted = (r: Running, items: Item[], of?: Job) => {
    const root = answerJob(r.view.answer),
      gone = items.filter(i => i.state === 'failed');
    for (const i of gone) {
      if (fullOf(r.view.ws, i.path)) continue;
      try {
        save(r, i, greyPlace(i.width, i.height), { due: true }, of);
        i.at = undefined;
      } catch (error) {
        log('pictures', `the place of a picture could not be kept: ${(error as Error).message}`);
      }
    }
    if (!root || gone.length === 0) return;
    root.unmade = { files: [...new Set([...(root.unmade?.files ?? []), ...gone.map(i => i.path)])], added: root.added ?? 0 };
    jobs.keep(root);
  };
  /** There is a picture now, so nothing is missing there any more. */
  const isThere = (ws: string, made: string) => {
    const root = answerJob(load(ws).find(m => same(m.path, made))?.answer);
    if (!root?.unmade) return;
    const files = root.unmade.files.filter(f => !same(f, made));
    root.unmade = files.length > 0 ? { ...root.unmade, files } : undefined;
  };

  // ---------- work that is built in parts

  const putOffOf = (answer: string) => [...batches.values()].find(r => r.view.answer === answer && r.view.phase === 'later');
  /** Each part may ask for pictures. Plain ones of the right size are there at once, and the real ones are made together at the end. */
  const putOff = (build: Job, ws: string, items: Item[], key: string, of: Job): string => {
    const wait = (build.conduct!.pictures ??= { items: [] }),
      r = putOffOf(build.id) ?? begin({ ws, answer: build.id, phase: 'later', model: painter()?.name ?? '', items: [] }),
      asked = r.view.items.filter(i => !items.some(x => same(x.path, i.path)));
    if (key) wait.key = key;
    r.view.items = [...asked, ...items];
    keepPlaces(r, of);
    for (const i of items.filter(x => x.state === 'waiting')) {
      const had = load(ws).find(m => same(m.path, i.path));
      try {
        if (had?.due && had.answer === build.id && had.width === i.width && had.height === i.height && fullOf(ws, i.path)) remember(ws, { ...had, shows: i.shows, style: i.style, place: i.place, people: i.people });
        else save(r, i, greyPlace(i.width, i.height), { due: true }, of);
        i.at = undefined;
        const { path: p, shows, style, place, people, width, height } = i;
        wait.items = [...wait.items.filter(x => !same(x.path, p)), { path: p, shows, style, place, people, width, height }];
      } catch (error) {
        Object.assign(i, { state: 'failed', why: (error as Error).message });
      }
    }
    jobs.keep(build);
    tell(r);
    const bad = items.filter(i => i.state === 'failed');
    return [
      `These pictures are made when all parts of the work are built. Until then a plain grey picture of the right size is at each path, so use them now:\n${items
        .filter(i => i.state !== 'failed')
        .map(i => `- ${i.path}, ${i.width} x ${i.height}: ${i.shows.slice(0, 140)}${i.people === 'real' ? ' (stays grey: the person puts their own photo there)' : ''}`)
        .join('\n')}`,
      bad.length > 0 ? `Not possible:\n${bad.map(i => `- ${i.path}: ${i.why}`).join('\n')}` : '',
      'Use exactly these paths, each with width, height and an alt text. Do not ask for the same ones again, and do not draw them yourself.',
    ]
      .filter(Boolean)
      .join('\n\n');
  };
  /** All parts are built, and the turn of the answer is given away: the real pictures are made. What is said of it goes to the model that writes the answer. */
  const finish = async (job: Job, signal: AbortSignal): Promise<string> => {
    const wait = job.conduct?.pictures;
    if (!wait) return '';
    const ws = job.workspaceId!,
      made = load(ws),
      // A part may have been taken back, and the person may have put a photo of their own there meanwhile.
      items = wait.items.filter(i => fullOf(ws, i.path) && made.some(m => same(m.path, i.path) && m.due)).map((i): Item => ({ ...i, state: 'waiting' }));
    const r = putOffOf(job.id) ?? begin({ ws, answer: job.id, phase: 'later', model: '', items: [] });
    if (r.stop.signal.aborted || items.length === 0) {
      job.conduct!.pictures = undefined;
      if (!over(r.view)) ended(r, r.stop.signal.aborted ? 'stopped' : 'done');
      return '';
    }
    r.view.items = [...r.view.items.filter(i => i.state === 'photo' || i.state === 'done'), ...items];
    r.view.startedAt = Date.now();
    const both = AbortSignal.any([signal, r.stop.signal]),
      writer = brains.get(job.brainId);
    let why = '';
    try {
      const p = painter() ?? (wait.key ? await fetched(r, wait.key, both) : undefined);
      if (!p) throw new Error('there is no model on this PC that can make pictures');
      const away = swaps(writer, p.brain);
      if (away) r.view.writer = writer!.row.name;
      await paint(r, p, both, job, away ? (governor.loadTimes.get(writer!.row.id) ?? LOAD_MS) : 0);
    } catch (error) {
      why = (error as Error).message;
    }
    if (signal.aborted) {
      // Paused or stopped: those that are still due are made when the work goes on.
      ended(r, 'stopped');
      throw new Error('Stopped.');
    }
    job.conduct!.pictures = undefined;
    const halt = r.stop.signal.aborted;
    ended(r, halt ? 'stopped' : why ? 'failed' : 'done', halt ? undefined : why || undefined);
    if (halt) halted(r, items, job);
    const good = items.filter(i => i.state === 'done').length,
      bad = items.length - good;
    return [
      good > 0 ? `${count(good, 'picture')} for this work ${good === 1 ? 'was' : 'were'} made by a picture model and put in place. Nobody looked at ${good === 1 ? 'it' : 'them'} yet; the person can, under "Pictures", and have any of them made anew.` : '',
      items.some(i => i.state === 'done' && i.people === 'made_up') ? 'The people in them are made up. Say so.' : '',
      bad > 0 ? `${count(bad, 'picture')} ${bad === 1 ? 'was' : 'were'} not made (${halt ? 'the person stopped this' : why || items.find(i => i.state === 'failed')?.why}), so a plain grey picture is still there. The person can have ${bad === 1 ? 'it' : 'them'} made under "Pictures". Say so.${halt ? ` Name what is missing: ${items.filter(i => i.state === 'failed').map(i => i.path).join(', ')}.` : ''}` : '',
      r.view.items.some(i => i.state === 'photo') ? 'Some pictures are grey places for photos of real people, which the person puts there under "Pictures". Say so.' : '',
    ]
      .filter(Boolean)
      .join(' ');
  };

  // ---------- the tool

  const placeOf = (ctx: ToolCtx) => workspaces.list().find(w => w.id === ctx.workspaceId);
  const may = (ctx: ToolCtx) => ctx.isOwner && !ctx.remote && !core.guards.strict(ctx) && !!ctx.aside && placeOf(ctx)?.write === true;
  /** The answer whose parts are being built one after the other (parts/conduct.ts), when a builder of it asks. */
  const inParts = (ctx: ToolCtx): Job | undefined => {
    const j = ctx.root ? jobs.live.get(ctx.root) : undefined;
    return j?.conduct && !j.conduct.ended ? j : undefined;
  };
  const answerOf = (ctx: ToolCtx) => ctx.root ?? ctx.jobId ?? '';
  const writerOf = (ctx: ToolCtx) => {
    const j = ctx.jobId ? jobs.live.get(ctx.jobId) : undefined;
    return j ? brains.get(j.brainId) : undefined;
  };
  const real = (l: Want[]) => l.filter(w => w.people === 'real');
  const lines = (l: Want[]) =>
    l
      .map(w => `${w.path} (${w.width} x ${w.height})${w.place ? `, ${w.place}` : ''}\n${w.people === 'real' ? 'A plain picture that keeps the place for your own photo. ' : w.people === 'made_up' ? 'With made-up people. ' : ''}${promptOf(w)}`)
      .join('\n\n');

  tools.register({
    name: 'make_pictures',
    title: 'Make pictures for the project',
    group: 'Files',
    risk: 'change',
    description:
      `Has real pictures (photos, illustrations, backgrounds) made by a picture model and saved as PNG files in the workspace. You get them during your work and can use them right away. Use it when the work should show pictures, such as a website, and draw only icons, logos and simple shapes yourself. Ask for ALL pictures of the whole request in ONE call, up to ${MOST}, before you write the pages: you are set aside while they are made, and being loaded again takes long. The picture model knows nothing of the project, so describe each picture exactly. Put words on the page and not into a picture. Never invent the face of somebody real, such as a named member of a group: use people "real" for them.`,
    parameters: {
      type: 'object',
      required: ['pictures'],
      properties: {
        pictures: {
          type: 'array',
          description: `1 to ${MOST} pictures.`,
          items: {
            type: 'object',
            required: ['path', 'shows', 'people'],
            properties: {
              path: { type: 'string', description: 'Where to save it, for example "assets/images/stage.png".' },
              shows: { type: 'string', description: 'What exactly is in it: who or what, doing what, where, the light, the colours, near or far. One to three sentences.' },
              style: { type: 'string', description: 'The same for pictures that belong together, for example "Photograph, warm stage light, shallow depth of field."' },
              place: { type: 'string', description: 'Where it goes, for example "top of index.html".' },
              width: { type: 'integer', description: 'In dots. Choose the shape of its place.' },
              height: { type: 'integer' },
              people: { type: 'string', enum: ['none', 'made_up', 'real'], description: 'real: a real, named person. A place for their own photo is made instead.' },
            },
          },
        },
      },
    },
    available: may,
    free: (_a, ctx) => placeOf(ctx)?.free === true,
    // Without a picture model there is one question, for the model and the pictures together.
    noAsk: a => painters().length === 0 && wantsFrom(a.pictures).some(w => w.people !== 'real'),
    summary(a, ctx) {
      const all = wantsFrom(a.pictures),
        photos = real(all).length,
        n = all.length - photos,
        p = painter(),
        writer = writerOf(ctx),
        name = placeOf(ctx)?.name ?? '',
        had = all.filter(w => fullOf(ctx.workspaceId!, w.path)).length;
      const swap = p && n && swaps(writer, p.brain) ? writer : undefined,
        ms = p && n ? likely(n, p.brain, swap) : undefined,
        later = n > 0 && !!inParts(ctx);
return planSaid({ n, model: p?.name, photos, name, had, later, ms, swap: swap?.row.name });
    },
    detail: a => lines(wantsFrom(a.pictures)),
    async run(a, ctx) {
      const all = wantsFrom(a.pictures),
        ws = ctx.workspaceId!,
        answer = answerOf(ctx),
        of = ctx.jobId ? jobs.live.get(ctx.jobId) : undefined;
      if (!may(ctx) || !of) throw new Error('Pictures can only be made by an answer in a workspace whose files may be changed.');
      if (Workspaces.inGit(all.map(w => w.path).join('/'))) throw new Error('Pictures cannot be saved there.');
      // Stopped once means stopped for this answer, until the person says something new.
      const root = jobs.live.get(answer);
      if (root?.unmade && (root.added ?? 0) <= root.unmade.added) return haltWords(root.unmade.files);
      const before = load(ws);
      if (before.filter(m => m.answer === answer).length + all.length > MOST_IN_ANSWER) throw new Error('Enough pictures were made in this answer. Use those that are there.');
      // After a pause the same is asked for again: what is there already stays.
      const items = all.map((w): Item => {
        const had = before.find(m => same(m.path, w.path));
        const there = had && !had.due && had.answer === answer && had.shows === w.shows && had.style === w.style && had.width === w.width && had.height === w.height && fullOf(ws, w.path);
        return { ...w, state: there ? (had.photo ? 'photo' : 'done') : 'waiting', ...(there ? { at: had.at } : {}) };
      });
      const due = () => items.filter(i => i.state === 'waiting' && i.people !== 'real');
      let p = painter(),
        key = '';
      if (due().length > 0 && !p) {
        const got = await wish(due().length, ctx);
        if ('no' in got) return `No pictures were made, because ${got.no}. ${DRAW}`;
        key = got.key;
      }
      const build = inParts(ctx);
      if (build) return putOff(build, ws, items, key, of);
      const writer = writerOf(ctx),
        r = begin({ ws, answer, phase: key ? 'download' : 'load', model: p?.name ?? '', items }),
        signal = AbortSignal.any([ctx.signal, r.stop.signal]);
      try {
        keepPlaces(r, of);
        if (due().length > 0) {
          tell(r);
          await ctx.aside!(async () => {
            if (key) p = await fetched(r, key, signal);
            const away = swaps(writer, p!.brain);
            if (away) r.view.writer = writer!.row.name;
            await paint(r, p!, signal, of, away ? (governor.loadTimes.get(writer!.row.id) ?? LOAD_MS) : 0);
            if (away && !ctx.signal.aborted) {
              r.view.phase = 'back';
              tell(r);
            }
          });
        }
      } catch (error) {
        if (ctx.signal.aborted) {
          ended(r, 'stopped');
          throw new Error('Stopped.');
        }
        if (!r.stop.signal.aborted) {
          ended(r, 'failed', (error as Error).message);
          return `The picture model could not be used: ${(error as Error).message}. ${DRAW}`;
        }
      }
      if (ctx.signal.aborted) {
        ended(r, 'stopped');
        throw new Error('Stopped.');
      }
      ended(r, r.stop.signal.aborted ? 'stopped' : 'done');
      if (r.stop.signal.aborted) halted(r, items, of);
      return said(items, r.stop.signal.aborted);
    },
  });

  /** What the coding model is told about them. */
  const said = (items: Item[], stopped: boolean): string => {
    const line = (i: Item) => `- ${i.path}, ${i.width} x ${i.height}: ${i.shows.slice(0, 140)}`,
      good = items.filter(i => i.state === 'done'),
      photos = items.filter(i => i.state === 'photo'),
      bad = items.filter(i => i.state === 'failed');
    return [
      good.length > 0 ? `Made and saved ${count(good.length, 'picture')}:\n${good.map(line).join('\n')}` : '',
      photos.length > 0
        ? `Plain grey pictures that keep the place for photos of real people:\n${photos.map(line).join('\n')}\nUse them where the photos go, and make no other picture of these people. Write beside each, on the page or in its alt text, whose photo is missing, and tell the person in your answer that they can put the real photos in with "Pictures" at the top of the workspace.`
        : '',
      bad.length > 0 && stopped ? haltWords(bad.map(i => i.path)) : '',
      bad.length > 0 && !stopped ? `Not made:\n${bad.map(i => `- ${i.path}: ${i.why}`).join('\n')}\nDo without these, or draw something simple as an SVG file.` : '',
      'Use exactly these paths, each with width, height and an alt text. You have not seen the pictures, so do not say what they look like beyond what you asked for. Do not ask for the same ones again. The person can look at them and have any of them made anew.',
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  /** No picture model is here. The person is asked once whether to get one. key: the download that brings it. */
  const wish = async (n: number, ctx: ToolCtx): Promise<{ key: string } | { no: string }> => {
    const answer = answerOf(ctx),
      running = catalog.downloads().find(x => BUSY.has(x.state) && catalog.known().some(e => e.id === x.id && e.kind === 'picture'));
    if (running) return { key: running.key };
    if (declined.has(answer)) return { no: 'the person was asked for a picture model already and did not want one now' };
    const o = await suggestion();
    if (!o) return { no: 'there is no picture model on this PC and Atlas cannot get a suitable one here. The person can look for one on the Models screen' };
    const yes = await tools.askAccess(ctx, {
      title: 'Get a picture model',
      summary: offerSaid(n, { name: o.name, size: gb(o.bytes), licence: o.licence }, placeOf(ctx)?.name ?? ''),
      risk: 'outside',
      yes: OFFER_YES,
    });
    if (ctx.signal.aborted) throw new Error('Stopped.');
    if (yes !== true) {
      declined.add(answer);
      return { no: yes === 'nobody' ? 'the person was asked whether to get a picture model and did not answer' : 'the person does not want to get a picture model now' };
    }
    try {
      return { key: catalog.start(o.id, o.file).key };
    } catch (error) {
      return { no: `the picture model could not be downloaded: ${(error as Error).message}` };
    }
  };

  // ---------- for the person: looking at them, and having one made anew

  const W = '/api/project-pictures/([\\w-]+)';
  const one = (ws: string, p: unknown): Made => {
    const m = load(ws).find(x => typeof p === 'string' && same(x.path, p));
    if (!m) throw fail(404, WHY.unknown);
    return m;
  };
  const open = (ws: string) => {
    const w = workspaces.get(ws);
    if (!w.write) throw fail(403, `"${w.name}" is set to look only. Allow changes for this workspace first.`);
  };
  const view = (ws: string) => {
    workspaces.get(ws);
    const p = painter();
    return {
      pictures: load(ws)
        .toReversed()
        .flatMap(({ answer: _a, seed: _s, was: _w, kept, ...m }) => {
          const full = fullOf(ws, m.path);
          return full ? [{ ...m, changedAt: fs.statSync(full).mtimeMs, back: !!kept && workspaces.keptPrint(ws, kept, true) !== null }] : [];
        }),
      batches: [...batches.values()].map(r => r.view).filter(b => b.ws === ws),
      model: p?.id ?? '',
      chosen: store.getSetting('pictures.brain', ''),
      models: painters().map(({ id, name, open: free, terms }) => ({ id, name, open: free, terms })),
      ms: p ? likely(1, p.brain) : undefined,
    };
  };
  routes[`GET ${W}`] = (_q, _r, _u, m) => view(m[1]);
  routes[`POST ${W}/again`] = async (req, _r, _u, m) => {
    pin(req);
    const b = await readJson(req),
      ws = m[1];
    open(ws);
    const had = one(ws, b.path),
      p = painter(typeof b.brainId === 'string' && b.brainId ? b.brainId : undefined);
    if (!p) throw fail(409, WHY.none);
    if ([...batches.values()].some(r => !over(r.view) && r.view.ws === ws && r.view.items.some(i => same(i.path, had.path) && (i.state === 'waiting' || i.state === 'making')))) throw fail(409, WHY.twice);
    let want: Want;
    try {
      [want] = wantsFrom([{ ...had, shows: b.shows ?? had.shows, people: had.people === 'real' ? 'made_up' : had.people }]);
    } catch {
      throw fail(400, WHY.words);
    }
    const r = begin({ ws, phase: 'load', model: p.name, items: [{ ...want, path: had.path, state: 'waiting' }] });
    void paint(r, p, r.stop.signal).then(
      () => ended(r, r.stop.signal.aborted ? 'stopped' : r.view.items[0].state === 'done' ? 'done' : 'failed', r.view.items[0].why),
      (error: unknown) => ended(r, 'failed', (error as Error).message),
    );
    return r.view;
  };
  routes[`POST ${W}/back`] = async (req, _r, _u, m) => {
    pin(req);
    const ws = m[1],
      b = await readJson(req);
    open(ws);
    const had = one(ws, b.path);
    if (!had.kept) throw fail(404, WHY.earlier);
    workspaces.restore(ws, had.kept);
    // What was there until now was kept by that, so the same button brings it back.
    const kept = workspaces.kept(ws).find((k: { path: string }) => same(k.path, had.path)) as { id: string } | undefined;
    remember(ws, { ...had, photo: undefined, own: undefined, due: undefined, ...had.was, was: about(had), kept: kept?.id, at: Date.now() });
    return view(ws);
  };
  routes[`POST ${W}/stop`] = async (req, _r, _u, m) => {
    const b = await readJson(req),
      r = batches.get(String(b.id));
    if (!r || r.view.ws !== m[1] || over(r.view)) throw fail(404, WHY.ended);
    r.stop.abort();
    // Nothing is being made yet, so nothing else would say that it has ended.
    if (r.view.phase === 'later') {
      const j = jobs.live.get(r.view.answer ?? '');
      if (j?.conduct) j.conduct.pictures = undefined;
      ended(r, 'stopped');
      halted(r, r.view.items, j);
    }
    return { ok: true };
  };
  routes[`PUT ${W}`] = async (req, _r, _u, m) => {
    pin(req);
    const b = await readJson(req);
    if (b.model !== '' && !painters().some(p => p.id === b.model)) throw fail(400, WHY.model);
    store.setSetting('pictures.brain', b.model);
    return view(m[1]);
  };
  // A picture of the person's own, which the screen has brought into the right size already.
  routes['POST /api/project-pictures/own/([\\w-]+)'] = async (req, _r, url, m) => {
    pin(req);
    const ws = m[1];
    open(ws);
    const had = one(ws, url.searchParams.get('path')),
      all: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MOST_PHOTO) throw fail(413, WHY.large);
      all.push(c as Buffer);
    }
    const bytes = Buffer.concat(all);
    if (!isPng(bytes)) throw fail(400, WHY.kind);
    const out = workspaces.writePicture(ws, had.path, bytes);
    isThere(ws, had.path);
    remember(ws, { ...had, was: about(had), kept: out.kept, photo: undefined, due: undefined, own: true, at: Date.now() });
    return view(ws);
  };

  core.parts.projectPictures = { may, finish };
  live.add({ core, batches });
}

const live = new Set<{ core: PartDeps['core']; batches: Map<string, Running> }>();

export const part: Part = {
  name: 'project-pictures',
  install,
  stop() {
    for (const l of live) {
      if (!l.core.jobs.closing) continue;
      for (const r of l.batches.values()) r.stop.abort();
      live.delete(l);
    }
  },
};
