// How good each model is at each kind of task, and how fast it really is here.
//
//   - A model starts with a mark worked out from what it is: its size, what it was made for, how far it was compressed.
//   - Thumbs up and down from people move the mark. So do the owner's own stars, which count most.
//   - Votes counted by other PCs in the mesh count half, and no PC can add more than a few to any one mark.
//   - Speeds come from finished work on this PC, never from a promise.
//
// Kept: counts, times, the kind of task and the name of the model. Never a word of what was asked or answered.
import crypto from 'node:crypto';
import type { Store } from '../store.ts';
import type { Brain } from '../brains/types.ts';
import { modelLabel } from '../brains/types.ts';
import { isTask, TASKS, type Task } from './tasks.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mesh_runs (job_id TEXT PRIMARY KEY, at INTEGER NOT NULL, user_id TEXT NOT NULL, task TEXT NOT NULL, family TEXT NOT NULL, brain_id TEXT NOT NULL, node TEXT NOT NULL,
  tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL, run_ms INTEGER NOT NULL, ok INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS mesh_runs_brain ON mesh_runs(brain_id, at);
CREATE INDEX IF NOT EXISTS mesh_runs_task ON mesh_runs(task, at);
CREATE TABLE IF NOT EXISTS mesh_votes (job_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, task TEXT NOT NULL, family TEXT NOT NULL, up INTEGER NOT NULL, PRIMARY KEY (job_id, user_id));
CREATE TABLE IF NOT EXISTS mesh_stars (family TEXT NOT NULL, task TEXT NOT NULL, stars INTEGER NOT NULL, PRIMARY KEY (family, task));
`;
class ScoreError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/**
 * The model itself, whatever file it came in: "Qwen3-8B-Q4_K_M.gguf", "qwen3:8b-q8_0" and "Qwen3 8B (Q6_K)" are all "qwen3-8b".
 * Votes for one count for all of them. label: from modelLabel(). name: used where the file name says nothing.
 */
export function familyOf(label: string, name = ''): string {
  let s = (!label || /^sha256[-:]/.test(label) ? name : label).toLowerCase().replace(/^.*[\\/]/, '').replace(/\.(gguf|safetensors|sft|ckpt)$/, '').replace(/:latest$/, '');
  s = s.replace(/[\s_:()]+/g, '-').replace(/-{2,}/g, '-');
  for (let again = true; again;) {
    const was = s;
    s = s.replace(/[-.](?:ud-)?(?:i?q\d+(?:-(?:k|0|1))?(?:-(?:xxs|xs|s|m|l|xl))?|b?f16|f32|fp\d+|int\d+|gguf|instruct|it|chat|qat|latest)-?$/, '');
    again = s !== was;
  }
  return s.replace(/[^\w.+-]/g, '').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
}
export const brainFamily = (b: Brain) => familyOf(modelLabel(b.row), b.row.name);

/** Billions of numbers in the model, from its name ("8b", "e4b", "35b-a3b"), or roughly from its size on disk. */
export function paramsOf(family: string, sizeMb = 0): number {
  const m = /(?:^|[-_ ])e?(\d+(?:\.\d+)?)b(?:[-_ .]|$)/.exec(family);
  return m ? clamp(Number(m[1]), 0.1, 2000) : sizeMb > 0 ? clamp(sizeMb / 620, 0.3, 2000) : 4;
}

/** The mark a model starts with, 0 to 1, before anyone has voted. */
export function startMark(family: string, task: Task, label = '', sizeMb = 0): number {
  if (task === 'picture') return 0.6;
  let q = 0.42 + 0.11 * Math.log(Math.max(0.5, paramsOf(family, sizeMb)));
  const coder = /coder|codestral|devstral|starcoder|\bcode\b/.test(family);
  const thinker = /qwen3|deepseek|gpt-oss|magistral|reason|think|-r1\b/.test(family) && !coder;
  if (task === 'coding') q += coder ? 0.12 : 0;
  else if (task === 'reasoning') q += thinker ? 0.07 : 0;
  else if (coder) q -= 0.08;
  // Hard compression costs quality.
  if (/(?:^|[-._:])i?q[23](?![0-9])/.test(label)) q -= 0.05;
  return clamp(q, 0.2, 0.9);
}

/** Roughly how fast a model writes when it has never been measured: larger is slower. */
export const guessSpeed = (sizeMb: number, onCard: boolean) => clamp(250_000 / Math.max(500, sizeMb), 4, 120) / (onCard ? 1 : 8);

export type Tally = { family: string; task: Task; up: number; down: number };
const START_WEIGHT = 8, STAR_WEIGHT = 40, PEER_CAP = 6;

export class Scores {
  private s: Store;
  private peers = new Map<string, Tally[]>();        // what other PCs counted, for as long as they are linked
  private cache = new Map<string, { at: number; v: any }>();
  constructor(store: Store) {
    this.s = store; store.db.exec(SCHEMA);
    store.run('DELETE FROM mesh_runs WHERE at < ?', Date.now() - 180 * 86_400_000);
  }
  private keep<T>(key: string, make: () => T): T {
    const c = this.cache.get(key);
    if (c && Date.now() - c.at < 5000) return c.v;
    if (this.cache.size > 3000) this.cache.clear();
    const v = make(); this.cache.set(key, { at: Date.now(), v }); return v;
  }

  // ---------- learning

  record(r: { jobId: string; userId: string; task: Task; family: string; brainId: string; node: string; tokensIn: number; tokensOut: number; runMs: number; ok: boolean }) {
    this.s.run('INSERT OR REPLACE INTO mesh_runs (job_id, at, user_id, task, family, brain_id, node, tokens_in, tokens_out, run_ms, ok) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      r.jobId, Date.now(), r.userId, r.task, r.family, r.brainId, r.node, r.tokensIn, r.tokensOut, Math.round(r.runMs), r.ok ? 1 : 0);
    this.cache.clear();
  }
  /** One vote for each person and answer. null takes it back. Only the person who asked, or the owner, may vote. */
  vote(jobId: string, userId: string, up: unknown): boolean | null {
    if (up !== true && up !== false && up !== null) throw new ScoreError(400, 'Thumbs up, thumbs down, or neither');
    const r = this.s.get<{ user_id: string; task: string; family: string; ok: number }>('SELECT user_id, task, family, ok FROM mesh_runs WHERE job_id = ?', jobId);
    if (!r || (r.user_id !== userId && userId !== 'owner')) throw new ScoreError(404, 'That answer can no longer be voted on');
    if (!r.ok) throw new ScoreError(409, 'Only a finished answer can be voted on');
    if (up === null) this.s.run('DELETE FROM mesh_votes WHERE job_id = ? AND user_id = ?', jobId, userId);
    else this.s.run('INSERT OR REPLACE INTO mesh_votes (job_id, user_id, at, task, family, up) VALUES (?,?,?,?,?,?)', jobId, userId, Date.now(), r.task, r.family, up ? 1 : 0);
    this.cache.clear();
    return up;
  }
  setStars(family: unknown, task: unknown, stars: unknown) {
    if (typeof family !== 'string' || !/^[\w.+-]{1,80}$/.test(family) || !isTask(task)) throw new ScoreError(400, 'That model or kind of task is not known');
    if (stars === null) this.s.run('DELETE FROM mesh_stars WHERE family = ? AND task = ?', family, task);
    else if (Number.isInteger(stars) && (stars as number) >= 1 && (stars as number) <= 5) this.s.run('INSERT OR REPLACE INTO mesh_stars (family, task, stars) VALUES (?,?,?)', family, task, stars);
    else throw new ScoreError(400, 'Choose from 1 to 5 stars');
    this.cache.clear();
  }
  /** What another PC in the mesh counted. Replaces what it said before. */
  heard(peerId: string, votes: Tally[] | null) { if (JSON.stringify(this.peers.get(peerId) ?? null) === JSON.stringify(votes)) return; if (votes) this.peers.set(peerId, votes); else this.peers.delete(peerId); this.cache.clear(); }
  /** The votes given on this PC, added up. This is all that other PCs are ever told, and what they told us is never passed on. */
  tallies(): Tally[] {
    return this.keep('tallies', () => this.s.all<any>('SELECT family, task, SUM(up) AS up, SUM(1 - up) AS down FROM mesh_votes WHERE at > ? GROUP BY family, task ORDER BY COUNT(*) DESC LIMIT 200', Date.now() - 365 * 86_400_000).map(r => ({ family: r.family, task: r.task, up: Number(r.up), down: Number(r.down) })));
  }
  /** "Delete records": what was run is forgotten. Votes stay as bare counts, tied to nobody, no answer and no time. */
  forget() {
    this.s.run('DELETE FROM mesh_runs');
    for (const v of this.s.all<{ rowid: number }>('SELECT rowid FROM mesh_votes')) this.s.run("UPDATE mesh_votes SET job_id = ?, user_id = '', at = ? WHERE rowid = ?", crypto.randomUUID(), Date.now(), v.rowid);
    this.cache.clear();
  }

  // ---------- asking

  /** The mark, 0 to 1, with everything known taken into account. */
  mark(family: string, task: Task, label = '', sizeMb = 0): number {
    return this.keep(`m|${family}|${task}|${label}|${sizeMb}`, () => {
      const d = this.detail(family, task);
      let sum = startMark(family, task, label, sizeMb) * START_WEIGHT, n = START_WEIGHT;
      if (d.stars) { sum = (d.stars * 0.2 - 0.05) * STAR_WEIGHT; n = STAR_WEIGHT; }
      sum += (d.up + d.peerUp / 2) * 0.95 + (d.down + d.peerDown / 2) * 0.08; n += d.up + d.down + (d.peerUp + d.peerDown) / 2;
      let q = sum / n;
      const f = this.s.get<{ n: number; bad: number }>("SELECT COUNT(*) AS n, SUM(1 - ok) AS bad FROM (SELECT ok FROM mesh_runs WHERE family = ? AND node = '' ORDER BY at DESC LIMIT 20)", family)!;
      if (f.n >= 3) q *= 1 - 0.5 * (Number(f.bad) / f.n);
      return clamp(q, 0.02, 0.98);
    });
  }
  detail(family: string, task: Task) {
    const own = this.tallies().find(t => t.family === family && t.task === task);
    let peerUp = 0, peerDown = 0;
    for (const list of this.peers.values()) {
      const t = list.find(x => x.family === family && x.task === task); if (!t) continue;
      // One PC's votes keep their balance but never weigh more than a few.
      const all = t.up + t.down, k = all > PEER_CAP ? PEER_CAP / all : 1;
      peerUp += t.up * k; peerDown += t.down * k;
    }
    const stars = this.keep('stars', () => new Map(this.s.all<any>('SELECT * FROM mesh_stars').map(r => [r.family + '|' + r.task, r.stars as number]))).get(family + '|' + task) ?? null;
    return { up: own?.up ?? 0, down: own?.down ?? 0, peerUp, peerDown, stars };
  }
  runs(family: string, task: Task): number { return this.keep(`r|${family}|${task}`, () => this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM mesh_runs WHERE family = ? AND task = ?', family, task)!.n); }
  /** Tokens a second a brain on this PC really writes, or null when it has not written enough yet. */
  speed(brainId: string): number | null {
    return this.keep(`s|${brainId}`, () => {
      const r = this.s.get<{ o: number | null; ms: number | null }>("SELECT SUM(tokens_out) AS o, SUM(run_ms) AS ms FROM (SELECT tokens_out, run_ms FROM mesh_runs WHERE brain_id = ? AND node = '' AND ok = 1 AND tokens_out >= 10 AND run_ms > 0 ORDER BY at DESC LIMIT 20)", brainId);
      return r?.o && r.ms ? Math.round(r.o * 10_000 / r.ms) / 10 : null;
    });
  }
  /** Only this PC makes videos, so the record of activity knows how long they take. */
  videoMs(brainId: string): number | null {
    return this.keep(`v|${brainId}`, () => { const r = this.s.get<{ ms: number | null }>("SELECT AVG(run_ms) AS ms FROM (SELECT run_ms FROM usage WHERE brain_id = ? AND kind = 'video' AND result = 'ok' ORDER BY at DESC LIMIT 5)", brainId); return r?.ms ? Math.round(r.ms) : null; });
  }
  pictureMs(brainId: string): number | null {
    return this.keep(`p|${brainId}`, () => { const r = this.s.get<{ ms: number | null }>("SELECT AVG(run_ms) AS ms FROM (SELECT run_ms FROM mesh_runs WHERE brain_id = ? AND node = '' AND ok = 1 AND task = 'picture' ORDER BY at DESC LIMIT 10)", brainId); return r?.ms ? Math.round(r.ms) : null; });
  }
  /** How long answers of this kind usually are, starting from a guess and leaning on experience. */
  usualLength(task: Task, guess: number): number {
    const r = this.keep(`l|${task}`, () => this.s.get<{ n: number; avg: number | null }>("SELECT COUNT(*) AS n, AVG(tokens_out) AS avg FROM (SELECT tokens_out FROM mesh_runs WHERE task = ? AND node = '' AND ok = 1 AND tokens_out > 0 ORDER BY at DESC LIMIT 50)", task)!);
    return Math.round((guess * 4 + (r.avg ?? 0) * r.n) / (4 + r.n));
  }
  table(models: { family: string; name: string; where: string[]; label: string; sizeMb: number; picture: boolean }[]) {
    return models.map(m => ({ family: m.family, name: m.name, where: m.where, scores: Object.fromEntries(TASKS.filter(t => (t === 'picture') === m.picture).map(t => {
      const d = this.detail(m.family, t);
      return [t, { score: Math.round(this.mark(m.family, t, m.label, m.sizeMb) * 100), up: Math.round(d.up + d.peerUp), down: Math.round(d.down + d.peerDown), runs: this.runs(m.family, t), stars: d.stars }];
    })) }));
  }
}
