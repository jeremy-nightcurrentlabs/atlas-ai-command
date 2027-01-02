// The one list of brains, kept in the database.
import crypto from 'node:crypto';
import fs, { forMoment, give } from '../rooms/fs.ts';
import path from 'node:path';
import type { Store } from '../store.ts';
import type { Brain, BrainKind, BrainRow } from './types.ts';
import { placeLabel, runsOnInternet } from './types.ts';
import { makeBrain } from './adapters.ts';
import { endGrok } from './grok.ts';
import { MODEL_ID } from './online.ts';
import { hasOnlineKey, isProvider, PROVIDERS } from './online-shared.ts';
import { ollamaModelsDir } from '../paths.ts';

const KINDS: BrainKind[] = ['builtin-text', 'builtin-image', 'builtin-video', 'ollama', 'openai', 'chatgpt', 'grok', 'online'];
/** The company a brain's questions go to, where that is known. */
const companyOf = (b: Brain): string | undefined => (b.row.kind === 'chatgpt' ? 'OpenAI' : b.row.kind === 'grok' ? 'xAI' : b.row.kind === 'online' && isProvider(b.row.config.provider) ? PROVIDERS[b.row.config.provider].company : undefined);

/** The files a model is made of. */
const filesOf = (b: BrainRow): string[] => [...new Set([b.config.modelPath, b.config.mmprojPath, b.kind === 'builtin-image' ? b.config.model : '', b.config.diffusionModel, b.config.highNoiseModel, b.config.llm, b.config.vae, b.config.t5xxl].filter((f): f is string => typeof f === 'string' && !!f))];
/** What the files of a brain take on the disk. Each file is looked at once: a model file does not change. */
const sizes = new Map<string, number>();
function fileBytes(b: Brain): number {
  if (!b.managed) return 0;
  const c = b.row.config, files = new Set([c.modelPath, c.mmprojPath, c.model, c.diffusionModel, c.highNoiseModel, c.llm, c.vae, c.t5xxl].filter((f): f is string => typeof f === 'string' && !!f));
  let n = 0;
  for (const f of files) { if (!sizes.has(f)) try { sizes.set(f, fs.statSync(f).size); } catch { continue; } n += sizes.get(f)!; }
  return n;
}

export class BrainRegistry {
  private store: Store;
  private map = new Map<string, Brain>();
  unread = 0;        // rows this version cannot read: what they use is not known, so their files must not be taken for unused
  constructor(store: Store) {
    this.store = store;
    for (const r of store.all<any>('SELECT * FROM brains ORDER BY created_at')) {
      try { this.map.set(r.id, makeBrain({ id: r.id, name: r.name, kind: r.kind, config: JSON.parse(r.config) })); } catch { this.unread++; /* skip a row this version cannot read */ }
    }
    this.openFiles();
  }
  /** A model that the owner keeps somewhere else may be looked at, and nothing beside it (rooms/fs.ts). */
  private openFiles() { give(this, [...this.map.values()].filter(b => b.managed).flatMap(b => filesOf(b.row)).map(f => ({ path: f, write: false, file: true }))); }
  close() { give(this, []); }
  /** Set by the pool: brains lent by other PCs. They are offered next to the owner's own, and are never kept in the database. */
  extra: { get(id: string): Brain | undefined; list(): Brain[] } | null = null;
  get = (id: string) => this.map.get(id) ?? this.extra?.get(id);
  list(): Brain[] { return [...this.map.values(), ...(this.extra?.list() ?? [])]; }

  add(input: { name: string; kind: BrainKind; config: Record<string, any> }, who = 'owner'): Brain {
    if (!KINDS.includes(input.kind)) throw new Error('Unknown kind of brain');
    const name = String(input.name ?? '').trim();
    if (!name) throw new Error('A brain needs a name');
    if (name.length > 80) throw new Error('That name is too long (80 letters at most)');
    this.check(input.kind, input.config);
    const row: BrainRow = { id: crypto.randomUUID().slice(0, 8), name, kind: input.kind, config: input.config };
    const brain = makeBrain(row);
    this.store.run('INSERT INTO brains (id, name, kind, config, created_at) VALUES (?,?,?,?,?)', row.id, row.name, row.kind, JSON.stringify(row.config), Date.now());
    this.store.logChange(who, `brain added: ${row.name}`, null, JSON.stringify({ kind: row.kind, config: row.config }));
    this.map.set(row.id, brain); this.openFiles(); sizes.clear();        // a file may have been put in the place of another
    this.added?.(brain);
    return this.map.get(row.id) ?? brain;
  }
  /** Set by the core: fits a new brain to this computer (see context.ts). */
  added: ((b: Brain) => void) | null = null;

  update(id: string, patch: { name?: string; config?: Record<string, any> }, who = 'owner'): Brain {
    const old = this.map.get(id);
    if (!old) throw new Error('That brain does not exist');
    if ((patch.name ?? '').length > 80) throw new Error('That name is too long (80 letters at most)');
    const row: BrainRow = { ...old.row, name: patch.name?.trim() || old.row.name, config: { ...old.row.config, ...(patch.config ?? {}) } };
    this.check(row.kind, row.config);
    this.store.run('UPDATE brains SET name = ?, config = ? WHERE id = ?', row.name, JSON.stringify(row.config), id);
    this.store.logChange(who, `brain changed: ${row.name}`, JSON.stringify(old.row.config), JSON.stringify(row.config));
    const brain = makeBrain(row);
    this.map.set(id, brain); this.openFiles();
    return brain;
  }

  remove(id: string, who = 'owner') {
    const old = this.map.get(id);
    if (!old) return false;
    this.store.run('DELETE FROM brains WHERE id = ?', id);
    this.store.logChange(who, `brain removed: ${old.row.name}`, JSON.stringify(old.row.config), null);
    this.map.delete(id); this.openFiles();
    if (old.row.kind === 'grok') endGrok(id);
    return true;
  }

  private check(kind: BrainKind, c: Record<string, any>) {
    const file = (p: unknown, what: string) => { if (typeof p !== 'string' || !forMoment(p, () => fs.existsSync(p), false)) throw new Error(`${what} was not found: ${p}`); };
    const url = (u: unknown) => { if (typeof u !== 'string') throw new Error('That address is not a web address'); try { const x = new URL(u); if (!/^https?:$/.test(x.protocol)) throw 0; } catch { throw new Error('That address is not a web address'); } };
    if (kind === 'builtin-text' && !c.engineCmd) { file(c.modelPath, 'The model file'); if (c.mmprojPath) file(c.mmprojPath, 'The picture-reading file'); }
    if (kind === 'builtin-image' && !c.engineCmd) {
      if (!c.model && !c.diffusionModel) throw new Error('A picture brain needs a model file');
      for (const [k, w] of [['model', 'The model file'], ['diffusionModel', 'The picture model file'], ['llm', 'The text-encoder file'], ['vae', 'The VAE file']] as const) if (c[k]) file(c[k], w);
    }
    if (kind === 'builtin-video' && !c.engineCmd) {
      for (const [k, w] of [['diffusionModel', 'The video model file'], ['t5xxl', 'The text-encoder file'], ['vae', 'The VAE file']] as const) file(c[k], w);
      if (c.highNoiseModel) file(c.highNoiseModel, 'The second video model file');
    }
    if (kind === 'ollama') { url(c.url); if (!c.model) throw new Error('Choose one of the Ollama models'); }
    if (kind === 'openai') { url(c.url); }
    if (kind === 'chatgpt' || kind === 'grok') {
      if (typeof c.agreedAt !== 'number') throw new Error('Using your own plan needs your clear yes first, on the Brains screen');
      if (typeof c.model !== 'string' || !/^[\w][\w.:-]{0,99}$/.test(c.model)) throw new Error('Choose one of the models in the list');
    }
    if (kind === 'online') {
      if (typeof c.agreedAt !== 'number') throw new Error('Using a model on the internet needs your clear yes first, on the Brains screen');
      if (!isProvider(c.provider)) throw new Error('Atlas does not know that company');
      if (typeof c.model !== 'string' || !MODEL_ID.test(c.model)) throw new Error('Choose one of the models in the list');
    }
  }

  view(b: Brain, remembered?: number) {
    const company = companyOf(b), disk = fileBytes(b);
    return { id: b.row.id, name: b.row.name, kind: b.row.kind, place: b.place, where: placeLabel(b.place), managed: b.managed,
      usesLocalGpu: b.usesLocalGpu, caps: b.caps, needMb: remembered ?? b.needMb(), measured: remembered !== undefined, ...(b.split?.() ? { sharesFromMb: b.split()!.leastMb } : {}),
      resume: b.caps.image || b.caps.video ? 'restarts with the same seed' : b.caps.canContinue ? 'continues where it stopped' : 'restarts on resume',
      ...(runsOnInternet(b) ? { online: true } : {}), ...(company ? { company } : {}), ...(disk ? { fileBytes: disk } : {}), ...(b.row.kind === 'online' && !hasOnlineKey(b.row.config.provider) ? { keyGone: true } : {}),
      config: b.row.config, ...(b.pool ? { pool: b.pool } : {}) };
  }
}

/** Model files an Ollama on this machine has already downloaded, usable by the built-in engine. Read-only. */
export function ollamaStoreModels(): { name: string; modelPath: string; mmprojPath?: string; sizeBytes: number }[] {
  const root = ollamaModelsDir();
  if (!root) return [];
  const out: { name: string; modelPath: string; mmprojPath?: string; sizeBytes: number }[] = [];
  const blob = (digest: string) => path.join(root, 'blobs', digest.replace(':', '-'));
  const walk = (dir: string, parts: string[]) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p, [...parts, e.name]); continue; }
      try {
        const m = JSON.parse(fs.readFileSync(p, 'utf8'));
        const layer = (t: string) => (m.layers ?? []).find((l: any) => l.mediaType === t);
        const model = layer('application/vnd.ollama.image.model');
        if (!model || !fs.existsSync(blob(model.digest))) continue;
        const proj = layer('application/vnd.ollama.image.projector');
        // manifests/<host>/<namespace>/<model>/<tag>
        const [, ns, name] = parts.slice(-3);
        const full = (ns === 'library' ? '' : ns + '/') + name + ':' + e.name;
        out.push({ name: full, modelPath: blob(model.digest), mmprojPath: proj && fs.existsSync(blob(proj.digest)) ? blob(proj.digest) : undefined, sizeBytes: model.size });
      } catch { /* not a manifest */ }
    }
  };
  const man = path.join(root, 'manifests');
  try { walk(man, []); } catch { /* unreadable */ }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
