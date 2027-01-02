// Atlas Proof: the proofs of this PC. Keeps them, runs them one at a time through the ordinary queue, and answers the screen.
//
// Atlas normally keeps no words. A proof has to: what was asked, the plan, the exam and the best few tries are kept in a folder of
// their own (<data>/proofs/<id>), for this user alone, until the owner deletes the proof. None of it is ever written to the log.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import net from 'node:net';
import path from 'node:path';
import type { Core } from '../core.ts';
import type { Brain } from '../brains/types.ts';
import { modelLabel, refusalsRemoved, runsOnInternet } from '../brains/types.ts';
import { reachOfAddress } from '../safety.ts';
import { brainFamily } from '../mesh/scores.ts';
import { APP_NAME, APP_VERSION } from '../app.ts';
import { log } from '../log.ts';
import { writeFileAtomic } from '../paths.ts';
import { cleanName } from '../handed.ts';
import { counting, makeCard, ownSigner, readProofFile, recheck, verifyCard, withStrength, type Signer } from './card.ts';
import { cleanExam, cleanPlan, line, print } from './exam.ts';
import { ProofError, better, makeExam, makePlan, runProof, score, tally, tidy, openOf, secretOf, type Attempt, type Results } from './run.ts';
import { measure } from './strength.ts';
import type { Ask, By, Card, Check, Exam, Marker, Plan, ProofFile, State, TryNote, Work } from './types.ts';

export const SPACE = 'proof';
const KEEP = 5, FULL_AT_END = 3, MOST = 200, ASK = 4000;
const PICTURE_ROOM = 12_000_000, CHECK_MS = 10 * 60_000;

type Kept = { n: number; results: Results; room: string; full: boolean; by: By };
type Saved = {
  v: 1; id: string; ask: string; title: string; state: State; createdAt: number; plannerId?: string; plan?: Plan;
  workerId?: string; examinerId?: string; worker?: By; examiner?: By; examPrint?: string; examSealedAt?: number; firstTryAt?: number;
  notes: TryNote[]; kept: Kept[]; triesOf?: number; hours?: number; endsAt?: number; dropped: { id: string; says: string; at: number }[]; trouble?: string; asked?: string[];
};
type Live = Saved & { exam?: Exam; card?: Card; doing?: { what: string; since: number; job?: string }; run?: { ac: AbortController; done: Promise<void> }; measuring?: { ac: AbortController; done: Promise<void> } };

class HttpError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
/** Why a run was ended from outside. */
class Ended extends Error { by: 'owner' | 'closing' | 'deleted'; constructor(by: Ended['by']) { super(by); this.by = by; } }
/** On the internet, or at an address that may be: only a server with a private number for an address is surely the owner's own (as in mesh.ts). */
const far = (b: Brain): boolean => {
  if (runsOnInternet(b)) return true;
  if (b.pool || b.managed || b.usesLocalGpu) return false;
  try { const host = new URL(b.row.config.url).hostname.replace(/^\[|\]$/g, ''); return !net.isIP(host) || reachOfAddress(host) === 'internet'; } catch { return true; }
};
const FINISHED: State[] = ['done', 'almost', 'stopped'];
const ID = /^[0-9a-f]{16}$/;

export class Proofs {
  private core: Core; private dir: string; private news: (id: string) => void; private room: () => Marker | Promise<Marker>;
  private all = new Map<string, Live>(); private waiting: string[] = []; private active = ''; private closing = false; private checking = false;
  private marker?: Marker; private turn: Promise<unknown> = Promise.resolve(); private own?: Signer;

  constructor(core: Core, o: { news: (id: string) => void; room: () => Marker | Promise<Marker> }) {
    this.core = core; this.news = o.news; this.room = o.room; this.dir = path.join(core.paths.root, 'proofs');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  // ---------- the folder

  private at(p: { id: string }, name: string) { return path.join(this.dir, p.id, name); }
  private save(p: Live) {
    if (!this.all.has(p.id)) return;                      // deleted meanwhile: nothing of it may come back
    const { exam, card, doing, run, measuring, ...keep } = p;
    writeFileAtomic(this.at(p, 'state.json'), JSON.stringify(keep));
    this.news(p.id);
  }
  private keepFile(p: Live, name: string, content: string | Buffer) {
    if (!this.all.has(p.id)) return;
    if (typeof content === 'string') writeFileAtomic(this.at(p, name), content); else fs.writeFileSync(this.at(p, name), content, { mode: 0o600 });
  }
  private workOf(p: Live, n: number): Work { return { kind: p.plan!.kind, content: fs.readFileSync(this.at(p, `try-${n}.txt`), 'utf8') }; }

  /** Called once at the start: what was under way goes on, and the jobs an earlier run left in the queue are stopped. */
  async start() {
    const old = [...this.core.jobs.live.values()].filter(j => j.space === SPACE);
    for (const j of old) { await this.core.jobs.stopJob(j.id).catch(() => {}); this.forget(j.id); }
    for (const id of fs.readdirSync(this.dir)) {
      if (!ID.test(id)) continue;
      try { this.all.set(id, this.read(id)); } catch { this.all.set(id, { v: 1, id, ask: '', title: 'A proof that cannot be read', state: 'failed', createdAt: this.born(id), notes: [], kept: [], dropped: [], trouble: 'Its files are damaged. It can only be deleted.' }); }
    }
    for (const p of [...this.all.values()].sort((a, b) => a.createdAt - b.createdAt)) this.go(p);
  }
  private born(id: string) { try { return Math.round(fs.statSync(path.join(this.dir, id)).mtimeMs); } catch { return Date.now(); } }
  private read(id: string): Live {
    const p = JSON.parse(fs.readFileSync(this.at({ id }, 'state.json'), 'utf8')) as Live;
    if (p.v !== 1 || p.id !== id || typeof p.ask !== 'string' || !Array.isArray(p.notes) || !Array.isArray(p.kept) || !Array.isArray(p.dropped)) throw new Error('damaged');
    if (p.plan) p.plan = cleanPlan(p.plan);
    if (p.examPrint) {
      let exam: Exam | null = null; try { exam = cleanExam(JSON.parse(fs.readFileSync(this.at(p, 'exam.json'), 'utf8')), p.plan!); } catch { /* below */ }
      if (exam && print(exam) === p.examPrint && exam.planPrint === print(p.plan)) p.exam = exam;
      else if (p.state !== 'done') { p.state = 'failed'; p.trouble = 'The exam in the folder is not the one that was locked, so this proof cannot go on.'; }
    }
    if (p.state === 'done') p.card = JSON.parse(fs.readFileSync(this.at(p, 'card.json'), 'utf8'));
    return p;
  }
  async close() {
    this.closing = true;
    const runs = [...this.all.values()].flatMap(p => [p.run, p.measuring].filter(r => !!r));
    for (const r of runs) r.ac.abort(new Ended('closing'));
    await Promise.race([Promise.all(runs.map(r => r.done)), new Promise(r => setTimeout(r, 3000).unref())]);
    await this.marker?.close().catch(() => {});
  }

  // ---------- the test room, one piece of work at a time

  /** For tests, and until the first use: which test room is used. */
  useRoom(room: () => Marker | Promise<Marker>) { this.room = room; this.marker = undefined; }
  private async getRoom(): Promise<Marker> { return this.marker ??= await this.room(); }
  async can(): Promise<{ can: boolean; why?: string }> { try { return await (await this.getRoom()).can(); } catch (e) { return { can: false, why: `The test room could not be started. ${line((e as Error).message, 200)}` }; } }
  private locked: Marker = {
    can: () => this.can(), close: async () => {},
    mark: (r, signal) => {
      const mine = this.turn.then(async () => { if (signal?.aborted) throw signal.reason; return (await this.getRoom()).mark(r, signal); });
      this.turn = mine.catch(() => {});
      return new Promise((ok, no) => {
        const gone = () => no(signal!.reason);
        if (signal?.aborted) return gone();
        signal?.addEventListener('abort', gone, { once: true });
        mine.then(ok, e => no(signal?.aborted ? signal.reason : new ProofError(`The test room could not be used. ${line((e as Error).message, 200)}`))).finally(() => signal?.removeEventListener('abort', gone));
      });
    },
  };

  // ---------- the brains

  private brains(): Brain[] {
    return this.core.brains.list().filter(b => { if (!b.caps.text || !this.core.people.mayUse('owner', b)) return false; try { this.core.catalog.allowBrain(b); return true; } catch { return false; } });
  }
  private by(b: Brain): By {
    return { model: line(b.pool?.name ?? b.row.name, 120) || 'a model', family: brainFamily(b), place: b.pool ? line(b.pool.peerName, 80) || 'another PC' : runsOnInternet(b) ? 'the internet' : far(b) ? 'another server' : b.place === 'network' ? 'a server on the network' : 'this PC' };
  }
  private mark(b: Brain) { const c = b.row.config; return this.core.mesh.scores.mark(brainFamily(b), 'coding', modelLabel(b.row), typeof c.sizeBytes === 'number' && c.sizeBytes > 0 ? c.sizeBytes / 1048576 : b.needMb()); }
  /** The best one works. Another one writes the exam: of another family and on another PC, when there is one that is about as good. */
  suggest(): { worker?: string; examiner?: string } {
    const l = this.brains().filter(b => !far(b)).map(b => ({ b, mark: this.mark(b), by: this.by(b) })).sort((x, y) => y.mark - x.mark);
    if (!l.length) return {};
    const w = l[0], fit = (x: typeof w) => x.mark + (x.by.family !== w.by.family ? 0.3 : 0) + (x.by.place !== w.by.place ? 0.15 : 0) - (refusalsRemoved(x.b) ? 0.1 : 0);
    const x = l.slice(1).sort((a, b) => fit(b) - fit(a))[0] ?? w;
    return { worker: w.b.row.id, examiner: x.b.row.id };
  }
  /** Who writes the plan when the owner did not say. Nothing leaves for another PC by itself unless the owner lets the pool do that. */
  private planner(): string | undefined {
    const l = this.brains().filter(b => !far(b) && (!b.pool || (this.core.pool.on() && this.core.pool.auto())));
    return l.sort((x, y) => this.mark(y) - this.mark(x))[0]?.row.id;
  }
  private need(id: unknown, what: string): Brain { const b = typeof id === 'string' ? this.brains().find(x => x.row.id === id) : undefined; if (!b) throw new HttpError(400, `Choose ${what} that is there`); return b; }
  private memory(b: Brain): number { const c = b.row.config; return typeof c.ctx === 'number' ? c.ctx : typeof c.numCtx === 'number' ? c.numCtx : 8192; }

  // ---------- asking, through the ordinary queue

  private forget(jobId: string) { const j = this.core.jobs.get(jobId); if (j?.result) { j.messages = undefined; j.partial = ''; } }
  /** places: hears on which PC it really ran. */
  private asker(p: Live, brainId: string, places: Set<string>): Ask {
    const { jobs, brains, ownerSwitch } = this.core;
    return async (messages, o = {}) => {
      while (true) {
        if (o.signal?.aborted) throw o.signal.reason;
        const b = brains.get(brainId);
        if (!b) throw Object.assign(new ProofError('The model that was chosen for this is not there any more.'), { final: true });
        // An answer never asks for more than the model's memory holds. Where that is not known, the server decides.
        const known = b.managed || typeof b.row.config.ctx === 'number' || typeof b.row.config.numCtx === 'number', used = messages.reduce((n, m) => n + m.content.length / 3.2 + 8, 0);
        const maxTokens = known ? Math.max(256, Math.min(o.maxTokens ?? Infinity, Math.floor(this.memory(b) - used))) : undefined;
        let job: ReturnType<typeof jobs.submitText>;
        try { job = jobs.submitText({ userId: 'owner', space: SPACE, brainId, messages, maxTokens, temperature: o.temperature, priority: 1, tools: false }); }
        catch (e) { throw Object.assign(new ProofError((e as Error).message), { final: true }); }
        if (p.doing) p.doing.job = job.id;
        const end = await new Promise<{ result?: string; detail: string; text: string; cut: boolean; refused: boolean }>((ok, no) => {
          const done = () => {
            jobs.off('finished', heard); o.signal?.removeEventListener('abort', gone);
            const e = { result: job.result, detail: job.detail, text: job.partial, cut: !!job.notes?.includes('reached the length limit'), refused: !!job.refused };
            places.add(job.ranOn ? line(job.ranOn, 80) || 'another PC' : this.by(b).place);
            setImmediate(() => this.forget(job.id));       // the others that listen are told first
            ok(e);
          };
          const heard = (j: { id: string }) => { if (j.id === job.id) done(); };
          const gone = () => { jobs.off('finished', heard); jobs.stopJob(job.id).catch(() => {}).then(() => { this.forget(job.id); no(o.signal!.reason); }); };
          jobs.on('finished', heard);
          o.signal?.addEventListener('abort', gone, { once: true });
          if (job.result) done(); else if (o.signal?.aborted) gone();
        });
        if (end.result === 'ok') return { text: end.text, cut: end.cut };
        // Stop on the owner's switch ends what runs and holds the rest: it is asked again, and waits until the owner resumes.
        if (end.result === 'stopped') { if (ownerSwitch.state !== 'open') continue; throw Object.assign(new ProofError('Its work was stopped on another screen.'), { final: true }); }
        throw Object.assign(new ProofError(end.refused ? end.detail : `The model could not answer: ${end.detail}`), end.refused ? { final: true } : {});
      }
    };
  }

  // ---------- running

  private doing(p: Live, what: string) { p.doing = { what, since: Date.now() }; this.news(p.id); }
  /** Puts a proof that has something to do to work. Plans at once, everything else one proof at a time. */
  private go(p: Live) {
    if (this.closing || p.run || this.waiting.includes(p.id)) return;
    if (p.state === 'planning') return this.begin(p, s => this.plan(p, s));
    if (p.state !== 'exam' && p.state !== 'trying') return;
    if (this.active) { this.waiting.push(p.id); this.doing(p, 'Waiting for another proof to finish'); return; }
    this.active = p.id;
    this.begin(p, s => this.prove(p, s), () => { this.active = ''; const next = this.all.get(this.waiting.shift() ?? ''); if (next) this.go(next); });
  }
  private begin(p: Live, work: (signal: AbortSignal) => Promise<void>, after?: () => void) {
    const ac = new AbortController();
    const done = work(ac.signal).catch(e => {
      const by = e instanceof Ended ? e.by : undefined;
      if (by === 'closing' || by === 'deleted') return;
      const planned = p.state === 'planning';
      p.state = by === 'owner' ? 'stopped' : planned ? 'failed' : 'stopped';
      p.trouble = by === 'owner' ? undefined : e instanceof ProofError ? e.message : 'Something went wrong inside Atlas.';
      if (!by && !(e instanceof ProofError)) log('proof', `a proof ended early: ${(e as Error).name}`);      // the kind of fault only: its words could hold content
    }).finally(() => {
      p.run = undefined; p.doing = undefined;
      try { if (!this.closing) this.save(p); } catch { log('proof', 'a proof could not be saved'); }
      if (!this.closing) after?.();
    });
    p.run = { ac, done };
  }
  private async plan(p: Live, signal: AbortSignal) {
    this.doing(p, 'Working out what "done" means');
    p.plan = await makePlan({ ask: this.asker(p, p.plannerId!, new Set()), request: p.ask, signal });
    p.title = p.plan.title; p.state = 'agree'; p.trouble = undefined;
  }
  /** The exam without what the owner took out. */
  private counts(p: Live): Exam { const out = new Set(p.dropped.map(d => d.says)), checks = counting(p.exam!, out); return { ...p.exam!, checks, open: p.exam!.open.filter(id => checks.some(c => c.id === id)) }; }

  private async prove(p: Live, signal: AbortSignal) {
    if (!p.exam) {
      const places = new Set<string>();
      this.doing(p, 'Writing the exam');
      const { exam } = await makeExam({ ask: this.asker(p, p.examinerId!, places), plan: p.plan!, marker: this.locked, signal, doing: w => this.doing(p, w) });
      const b = this.core.brains.get(p.examinerId!);      // the brain may have been changed since the owner chose it: who really did it is what counts
      p.examiner = { ...(b ? this.by(b) : p.examiner!), place: [...places].join(' and ') || p.examiner!.place };
      // Sealed: from here on the fingerprint is known, and the exam is never changed.
      this.keepFile(p, 'exam.json', JSON.stringify(exam));
      p.exam = exam; p.examPrint = print(exam); p.examSealedAt = Date.now();
    }
    if (p.state !== 'trying' || !p.endsAt) { p.state = 'trying'; p.endsAt = Date.now() + p.hours! * 3_600_000; }
    this.save(p);
    if (this.won(p)) return;                               // Atlas was closed between the winning try and its card
    const places = new Set<string>(), worker = this.core.brains.get(p.workerId!);
    const { why, about } = await runProof({
      ask: this.asker(p, p.workerId!, places), plan: p.plan!, exam: this.counts(p), marker: this.locked, request: p.ask, memory: worker ? this.memory(worker) : undefined,
      tries: p.triesOf!, from: p.notes.length, asked: p.asked, until: p.endsAt, signal,
      doing: (w, n) => { if (!p.firstTryAt) { p.firstTryAt = Date.now(); this.save(p); } this.doing(p, `Try ${n}: ${w[0].toLowerCase()}${w.slice(1)}`); },
      onTry: (note, made) => { this.took(p, note, made, [...places].join(' and ')); places.clear(); },
    });
    if (this.won(p)) return;
    this.doing(p, 'Marking the best tries with the whole exam');
    await this.markAgain(p, this.ranked(p).slice(0, FULL_AT_END).filter(k => !k.full), signal).catch(e => { if (signal.aborted) throw e; });     // without it the best one is still shown, with what is known
    if (this.won(p)) return;
    p.state = 'almost';
    if (about) p.asked = [...p.asked ?? [], about];
    if (why === 'same') p.trouble = 'The last three tries failed the same one or two checks and passed the others they took. So either the work has a stubborn fault or the exam is wrong. Atlas cannot tell, so it stopped to ask you.';
  }
  private workerNow(p: Live): By { const b = this.core.brains.get(p.workerId!); return b ? this.by(b) : p.worker!; }
  private noteOf(p: Live, n: number) { return p.notes.find(x => x.n === n)!; }
  private ranked(p: Live): Kept[] { return [...p.kept].sort((a, b) => better(this.noteOf(p, a.n), this.noteOf(p, b.n)) || b.n - a.n); }
  private took(p: Live, note: TryNote, made: Attempt, place: string) {
    p.notes.push(note);
    if (made.work && made.report) {
      this.keepFile(p, `try-${note.n}.txt`, made.work.content); this.picture(p, note.n, made.report.picture);
      p.kept.push({ n: note.n, results: { basics: made.report.basics, checks: made.report.checks }, room: line(made.report.room, 200) || 'the test room', full: made.full, by: { ...this.workerNow(p), ...(place ? { place } : {}) } });
      for (const k of this.ranked(p).slice(KEEP)) { p.kept.splice(p.kept.indexOf(k), 1); for (const f of [`try-${k.n}.txt`, `picture-${k.n}.png`]) fs.rmSync(this.at(p, f), { force: true }); }
    }
    this.save(p);
  }
  private picture(p: Live, n: number, base64?: string) {
    if (!base64 || base64.length > PICTURE_ROOM) return;
    const b = Buffer.from(base64, 'base64');
    if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) this.keepFile(p, `picture-${n}.png`, b);
  }
  /** Marks kept tries with everything that counts now. No model is asked, so nothing learned here reaches one. */
  private async markAgain(p: Live, list: Kept[], signal: AbortSignal) {
    const exam = this.counts(p);
    for (const k of list) {
      const r = await this.locked.mark({ work: this.workOf(p, k.n), names: p.plan!.names, checks: exam.checks, picture: true }, signal);
      k.results = { basics: r.basics.map(tidy), checks: tally(r, exam.checks) }; k.full = true; k.room = line(r.room, 200) || k.room;
      Object.assign(this.noteOf(p, k.n), score(k.results, exam, true), { basicsOf: k.results.basics.length, openOf: openOf(exam).length, secretOf: secretOf(exam).length });
      this.picture(p, k.n, r.picture); this.save(p);
    }
  }
  /** The best try passed everything: the card is made and it is done. */
  private won(p: Live): boolean {
    const k = this.ranked(p)[0];
    if (!k || !k.full || !this.noteOf(p, k.n).passed) return false;
    this.own ??= ownSigner(path.join(this.core.paths.root, 'proof-key.pem'));
    p.card = makeCard({ id: p.id, app: `${APP_NAME} ${APP_VERSION}`, madeAt: Date.now(), ask: p.ask, plan: p.plan!, exam: p.exam!, examSealedAt: p.examSealedAt!, firstTryAt: p.firstTryAt!, tries: p.notes.length, wonAt: k.n,
      worker: k.by, examiner: p.examiner!, results: { ...k.results, room: k.room }, dropped: p.dropped.map(d => ({ says: d.says, by: 'owner', at: d.at })) }, this.workOf(p, k.n), this.own);
    this.keepFile(p, 'card.json', JSON.stringify(p.card));
    p.state = 'done'; p.trouble = undefined;
    this.measure(p, k);
    return true;
  }
  /**
   * How much the exam notices, found out after the work was handed over, so that nobody waits for it. Until then, and when it is
   * stopped or fails, the card says that it was not measured. No model is asked and none hears of it.
   */
  private measure(p: Live, k: Kept) {
    const ac = new AbortController(), card = p.card!;
    const done = (async () => {
      const s = await measure({ work: this.workOf(p, k.n), names: p.plan!.names, checks: this.counts(p).checks, marker: this.locked, seed: card.workPrint, signal: ac.signal });
      if (!s || ac.signal.aborted || p.card !== card) return;
      const now = withStrength(card, s, this.own!);
      this.keepFile(p, 'card.json', JSON.stringify(now)); p.card = now;
    })().catch(e => { if (!ac.signal.aborted) log('proof', `how much an exam notices could not be measured: ${(e as Error).name}`); })
      .finally(() => { p.measuring = undefined; if (!this.closing && this.all.has(p.id)) this.news(p.id); });
    p.measuring = { ac, done };
  }

  // ---------- what the owner does

  get(id: string): Live { const p = this.all.get(id); if (!p) throw new HttpError(404, 'That proof does not exist'); return p; }
  create(b: any): { id: string } {
    if (typeof b?.ask !== 'string' || !b.ask.trim()) throw new HttpError(400, 'Say what you want made');
    // The words go on a card that others read: characters that cannot be seen or that turn text around are left out.
    const ask = b.ask.toWellFormed().replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    if (!ask) throw new HttpError(400, 'Say what you want made');
    if (ask.length > ASK) throw new HttpError(400, `That is too long. Use up to ${ASK} letters`);
    if (this.all.size >= MOST) throw new HttpError(409, `There are ${MOST} proofs already. Delete some first`);
    const plannerId = b.plannerId === undefined || b.plannerId === null ? this.planner() : this.need(b.plannerId, 'a brain').row.id;
    if (!plannerId) throw new HttpError(409, 'There is no brain that can write yet. Add one on the Models screen');
    const id = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(path.join(this.dir, id), { mode: 0o700 });
    const p: Live = { v: 1, id, ask, title: line(ask, 60), state: 'planning', createdAt: Date.now(), plannerId, notes: [], kept: [], dropped: [] };
    this.all.set(id, p);
    try { this.save(p); } catch (e) { this.all.delete(id); fs.rmSync(path.join(this.dir, id), { recursive: true, force: true }); throw e; }
    this.go(p);
    return { id };
  }
  /** All of it or, when it cannot be written down (a full disk), nothing. */
  private change(p: Live, to: Partial<Live>) { const was = { ...p }; Object.assign(p, to); try { this.save(p); } catch (e) { for (const k of Object.keys(to)) (p as any)[k] = (was as any)[k]; throw e; } }
  private howLong(b: any) {
    if (!Number.isInteger(b?.tries) || b.tries < 1 || b.tries > 200) throw new HttpError(400, 'Choose between 1 and 200 tries');
    if (typeof b.hours !== 'number' || !(b.hours >= 0.1 && b.hours <= 24)) throw new HttpError(400, 'Choose between 0.1 and 24 hours');
    return { tries: b.tries as number, hours: b.hours as number };
  }
  private async roomReady() { const r = await this.can(); if (!r.can) throw new HttpError(409, r.why || 'The test room cannot be used on this PC'); }
  async agree(id: string, b: any) {
    const p = this.get(id), { tries, hours } = this.howLong(b);
    if (p.state !== 'agree') throw new HttpError(409, 'This proof is not waiting for your yes');
    let plan: Plan; try { plan = cleanPlan(b.plan); } catch (e) { throw new HttpError(400, `The plan cannot be used. ${(e as Error).message}`); }
    const w = this.need(b.worker, 'a brain to do the work'), x = this.need(b.examiner, 'a brain to write the exam');
    await this.roomReady();
    if (p.state !== 'agree' || !this.all.has(id)) throw new HttpError(409, 'This proof is not waiting for your yes');
    this.change(p, { plan, title: plan.title, workerId: w.row.id, examinerId: x.row.id, worker: this.by(w), examiner: this.by(x), triesOf: tries, hours, endsAt: undefined, state: 'exam', trouble: undefined });
    this.go(p);
    return this.view(p);
  }
  async stop(id: string) {
    const p = this.get(id);
    const i = this.waiting.indexOf(id);
    if (i >= 0) { this.waiting.splice(i, 1); p.state = 'stopped'; p.doing = undefined; this.save(p); }
    else if (p.run) { p.run.ac.abort(new Ended('owner')); await p.run.done; }
    else if (p.measuring) { p.measuring.ac.abort(new Ended('owner')); await p.measuring.done; }
    else if (['planning', 'exam', 'trying'].includes(p.state)) { p.state = 'stopped'; this.save(p); }
    return this.view(p);
  }
  async again(id: string, b: any) {
    const p = this.get(id), { tries, hours } = this.howLong(b);
    const may = () => { if ((p.state !== 'almost' && p.state !== 'stopped') || p.run || !this.all.has(id)) throw new HttpError(409, 'More tries are possible once this proof has ended without passing'); };
    may();
    if (p.plan) await this.roomReady();
    may();
    // Stopped before the owner agreed: the plan comes first. Stopped before the exam was sealed: the exam does.
    // The time begins with the first try, not while it waits for another proof.
    if (!p.workerId) this.change(p, { state: p.plan ? 'agree' : 'planning', trouble: undefined });
    else this.change(p, { trouble: undefined, state: p.exam ? 'trying' : 'exam', triesOf: p.notes.length + tries, hours, endsAt: undefined });
    this.go(p);
    return this.view(p);
  }
  /** The owner says a check is wrong. The sealed exam stays as it is: the card names what was taken out. */
  async drop(id: string, b: any) {
    const p = this.get(id);
    if ((p.state !== 'almost' && p.state !== 'stopped') || !p.exam || p.run) throw new HttpError(409, 'A check can be taken out once the tries have ended without passing');
    const now = this.counts(p).checks, ids: unknown[] = Array.isArray(b?.checks) ? [...new Set(b.checks)] : [], out = now.filter(c => ids.includes(c.id));
    if (!out.length || out.length !== ids.length) throw new HttpError(400, 'Say which checks to take out');
    if (out.length === now.length) throw new HttpError(400, 'At least one check has to stay');
    await this.roomReady();
    if (p.run || !this.all.has(id) || (p.state !== 'almost' && p.state !== 'stopped')) throw new HttpError(409, 'This proof is busy');
    this.change(p, { dropped: [...p.dropped, ...out.map(c => ({ id: c.id, says: c.says, at: Date.now() }))] });
    const was = p.state;
    this.begin(p, async signal => { this.doing(p, 'Marking the kept tries again'); await this.markAgain(p, this.ranked(p), signal); if (!this.won(p)) p.state = was; });
    await p.run!.done;
    return this.view(p);
  }
  async remove(id: string) {
    const p = this.get(id), i = this.waiting.indexOf(id), runs = [p.run, p.measuring].filter(r => !!r);
    this.all.delete(id); if (i >= 0) this.waiting.splice(i, 1);
    for (const r of runs) { r.ac.abort(new Ended('deleted')); await r.done; }
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
    this.news(id);
    return { ok: true };
  }

  // ---------- what is handed over

  private best(p: Live): Kept | undefined { return p.card ? p.kept.find(k => k.n === p.card!.wonAt) : this.ranked(p)[0]; }
  /** The work that passed, or the best one so far once the tries have ended. */
  work(id: string): { work: Work; name: string } {
    const p = this.get(id), k = FINISHED.includes(p.state) ? this.best(p) : undefined;
    if (!k) throw new HttpError(404, 'There is nothing to hand over yet');
    return { work: this.workOf(p, k.n), name: this.fileName(p, p.plan!.kind === 'page' ? '.html' : '.js') };
  }
  private fileName(p: Live, end: string) { let n = 'proof'; try { n = cleanName(p.title.replace(/[\\/]/g, '-')).slice(0, 80); } catch { /* nothing usable in the title */ } return n + end; }
  file(id: string): { file: ProofFile; name: string } {
    const p = this.get(id);
    if (p.state !== 'done' || !p.card) throw new HttpError(404, 'There is no card: nothing has passed yet');
    const file = readProofFile({ atlasProof: 1, card: p.card, work: this.work(id).work }), v = verifyCard(file);
    if (v.why) throw new HttpError(409, `This proof was changed in Atlas's own folder and is not handed over. ${v.why}`);
    return { file, name: this.fileName(p, '.atlasproof') };
  }
  pictureFile(id: string): string {
    const p = this.get(id), k = FINISHED.includes(p.state) ? this.best(p) : undefined, f = k && this.at(p, `picture-${k.n}.png`);
    if (!f || !fs.existsSync(f)) throw new HttpError(404, 'There is no picture of it');
    return f;
  }
  saveTo(id: string, b: any) {
    const { work } = this.work(id);
    if (typeof b?.workspaceId !== 'string' || typeof b.path !== 'string' || !b.path.trim()) throw new HttpError(400, 'Choose a workspace and a name for the file');
    return { path: this.core.workspaces.write(b.workspaceId, b.path, work.content, { create: true }).path };
  }
  /** A proof file from anywhere: is it as it was signed, and does the work still pass, here, now. */
  async check(v: unknown, signal?: AbortSignal) {
    const file = readProofFile(v), verdict = verifyCard(file);
    if (this.checking) throw new HttpError(409, 'Another proof file is being checked. Wait until that is done');
    this.checking = true;
    try { return await this.checked(file, verdict, AbortSignal.any([AbortSignal.timeout(CHECK_MS), ...(signal ? [signal] : [])])); } finally { this.checking = false; }
  }
  private async checked(file: ProofFile, verdict: ReturnType<typeof verifyCard>, signal: AbortSignal) {
    await this.roomReady();
    this.own ??= ownSigner(path.join(this.core.paths.root, 'proof-key.pem'));
    let report; try { report = await recheck(file, this.locked, signal); } catch (e) { throw new HttpError(409, signal.aborted ? 'The checks took too long, so they were stopped.' : (e as Error).message); }
    return { ...verdict, mine: verdict.signed && file.card.key === this.own.key, card: file.card, report };
  }

  // ---------- for the screens

  busy() { let running = 0; for (const p of this.all.values()) if (p.run) running++; return { running, waiting: this.waiting.length }; }
  row(p: Live) {
    const best = [...p.notes].sort((a, b) => better(a, b) || b.n - a.n)[0];
    return { id: p.id, title: p.title, state: p.state, createdAt: p.createdAt, tries: p.notes.length, ...(best ? { best } : {}), ...(p.trouble ? { trouble: p.trouble } : {}) };
  }
  view(p: Live) {
    const ended = FINISHED.includes(p.state), exam = p.exam && this.counts(p), k = ended ? this.best(p) : undefined;
    const job = p.doing?.job ? this.core.jobs.live.get(p.doing.job) : undefined, sw = this.core.ownerSwitch.state;
    const waits = job && job.state !== 'running' ? (sw === 'open' ? ' (waiting for its turn)' : ' (waiting, because Atlas is paused)') : '';
    let size: number | undefined; if (k) try { size = fs.statSync(this.at(p, `try-${k.n}.txt`)).size; } catch { /* gone */ }
    return {
      ...this.row(p), ask: p.ask, plan: p.plan, worker: p.card?.worker ?? p.worker, examiner: p.examiner, examPrint: p.examPrint, examSealedAt: p.examSealedAt,
      checks: exam && { open: openOf(exam), secretCount: secretOf(exam).length, ...(ended ? { secret: secretOf(exam) } : {}) },
      notes: p.notes, ...(p.doing ? { doing: { what: p.doing.what + waits, since: p.doing.since } } : {}), endsAt: p.endsAt, triesOf: p.triesOf, card: p.card, ...(p.measuring ? { measuring: true } : {}),
      ...(k ? { results: k.results } : {}), ...(p.dropped.length ? { dropped: p.dropped.map(d => ({ says: d.says, at: d.at })) } : {}), ...(ended && exam ? { disputed: this.disputed(p, exam.checks), passed: exam.checks.filter(c => p.kept.some(k => k.results.checks.some(m => m.id === c.id && m.ok))).map(c => c.id) } : {}), size,
    };
  }
  /** Checks that were tried on kept work and that none of it passed: perhaps the check is wrong, not the work. */
  private disputed(p: Live, checks: Check[]): string[] {
    return checks.filter(c => { const seen = p.kept.flatMap(k => k.results.checks.filter(m => m.id === c.id)); return seen.length > 0 && !seen.some(m => m.ok); }).map(c => c.id);
  }
  async home() {
    return { room: await this.can(), brains: this.brains().map(b => { const x = this.by(b); return { id: b.row.id, name: x.model, family: x.family, place: x.place, internet: far(b) }; }), suggest: this.suggest(),
      proofs: [...this.all.values()].sort((a, b) => b.createdAt - a.createdAt).map(p => this.row(p)) };
  }
}
