// The owner switch. Four positions: open, paused, draining ("finish, then hold"), held.
// Pause and Stop free the graphics card: every engine Atlas started is stopped, and the freed
// memory is measured to confirm.
import { EventEmitter } from 'node:events';
import type { Store } from './store.ts';
import type { Governor } from './governor.ts';
import type { Jobs, Job } from './jobs.ts';
import type { Brain } from './brains/types.ts';
import type { GpuReading } from './gpu.ts';
import { aiLog, log } from './log.ts';

export type SwitchState = 'open' | 'paused' | 'draining' | 'held';

export type SwitchReport = {
  state: SwitchState; at: number; action: string;
  jobsPaused: number; jobsStopped: number; jobsWaiting: number;
  answers: number; pictures: number; videos: number;      // what kind of running work was paused or stopped
  enginesStopped: number; gpuBefore: GpuReading | null; gpuAfter: GpuReading | null;
  why?: string;                           // set when Atlas did it by itself
};

type Deps = { store: Store; governor: Governor; jobs: Jobs; brain: (id: string) => Brain | undefined };

export class OwnerSwitch extends EventEmitter {
  private d: Deps;
  state: SwitchState;
  lastReport: SwitchReport | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  private finishingDrain = false;

  constructor(deps: Deps) {
    super();
    this.d = deps;
    // The position survives a restart. A restart while draining has nothing left running, so it is held.
    const saved = deps.store.getSetting<SwitchState>('switch.state', 'open');
    this.state = saved === 'draining' ? 'held' : saved;
    deps.governor.setOpen(this.state === 'open');
    deps.jobs.on('settled', () => { if (this.state === 'draining') this.serial(() => this.checkDrained()).catch(() => {}); });
  }

  private set(state: SwitchState, action: string, why?: string) {
    this.state = state;
    this.d.store.setSetting('switch.state', state);
    log('switch', `${action} -> ${state}`);
    aiLog('--------', `ATLAS IS NOW ${state.toUpperCase()}`, { by: why ? 'Atlas itself' : 'the owner', action, why });
    this.emit('change', state);
  }

  /** Work that uses this machine. Work on another machine is left alone by Pause. */
  private usesThisMachine = (j: Job) => {
    const b = this.d.brain(j.brainId);
    return !j.awayId && (!b || b.managed || b.usesLocalGpu);       // a job the pool sent to another PC is not work on this one
  };

  /** Is this PC working for Atlas right now: an answer, a picture, or a model being loaded? */
  busyHere(): boolean { return this.d.jobs.runningJobs().some(this.usesThisMachine) || this.d.governor.snapshot().loaded.some(l => l.state !== 'idle'); }

  /** One switch action at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.busy.then(fn, fn);
    this.busy = p.catch(() => {});
    return p;
  }

  private async freeCard(action: string, state: SwitchState, how: 'pause' | 'stop', why?: string): Promise<SwitchReport> {
    const g = this.d.governor, jobs = this.d.jobs;
    const gpuBefore = g.lastReading;
    g.setOpen(false);                          // nothing new starts from this moment
    this.set(state, action, why);
    // Jobs the pool sent to another PC come home: they are stopped there and wait here like any other job.
    await jobs.comeHome();
    const before = await this.measure();
    const running = jobs.runningJobs().filter(this.usesThisMachine);
    const usedExternal = new Set(running.map(j => j.brainId));
    const pausedEarlier = how === 'stop' ? jobs.pausedJobs().filter(this.usesThisMachine) : [];
    if (how === 'pause') await jobs.pauseRunning(this.usesThisMachine);
    else { await jobs.stopRunning(this.usesThisMachine); jobs.stopPaused(this.usesThisMachine); }
    const engines = g.loadedCount();
    await g.stopAllEngines(why ?? (how === 'pause' ? 'the owner pressed Pause' : 'the owner pressed Stop'));
    // Servers Atlas does not own are only asked, and only if you allowed it for that brain.
    for (const id of usedExternal) {
      const b = this.d.brain(id);
      if (b && !b.managed && b.usesLocalGpu && b.row.config.politeUnload === true) await b.politeUnload?.();
    }
    const after = await this.measure();
    const rep: SwitchReport = { state, at: Date.now(), action, jobsPaused: how === 'pause' ? running.length : 0, jobsStopped: how === 'stop' ? running.length + pausedEarlier.length : 0,
      answers: [...running, ...pausedEarlier].filter(j => j.kind === 'text').length, pictures: [...running, ...pausedEarlier].filter(j => j.kind === 'image').length, videos: [...running, ...pausedEarlier].filter(j => j.kind === 'video').length,
      jobsWaiting: g.snapshot().queue.length, enginesStopped: engines, gpuBefore: before ?? gpuBefore, gpuAfter: after, ...(why ? { why } : {}) };
    this.lastReport = rep;
    this.emit('change', this.state);
    return rep;
  }

  private measure(): Promise<GpuReading | null> { return this.d.governor.measure(); }

  /** Pause: running work stops now and keeps its place; graphics memory is freed. */
  pause() { return this.serial(() => this.freeCard('pause', 'paused', 'pause')); }

  /**
   * Pause without the owner, because this PC is too hot. If the owner has already paused or stopped Atlas by the time
   * its turn comes, that stays as it is and the answer is null. first() is called just before anything is stopped.
   */
  tooHot(why: string, first?: () => void): Promise<SwitchReport | null> {
    return this.serial(async () => {
      if (this.state === 'paused' || this.state === 'held') return null;
      first?.();
      return this.freeCard('too hot', 'paused', 'pause', why);
    });
  }

  /** Stop: running work ends now, nothing saved; new work waits. */
  stop() { return this.serial(() => this.freeCard('stop', 'held', 'stop')); }

  /** Finish, then hold: running work finishes, new work waits, then memory is freed. */
  drain() {
    return this.serial(async () => {
      if (this.state !== 'open') return this.state;
      this.d.governor.setOpen(false, true);
      this.set('draining', 'finish then hold');
      await this.d.jobs.comeHome();              // work sent to another PC does not keep this one from holding
      await this.checkDrained();
      return this.state;
    });
  }

  private async checkDrained() {
    if (this.state !== 'draining' || this.finishingDrain) return;
    if (this.d.jobs.runningJobs().filter(this.usesThisMachine).length > 0) return;
    this.finishingDrain = true;                // a second "settled" event does nothing
    const engines = this.d.governor.loadedCount();
    const before = await this.measure();
    await this.d.governor.stopAllEngines('the last job finished; holding for the owner');
    const after = await this.measure();
    this.lastReport = { state: 'held', at: Date.now(), action: 'finish then hold', jobsPaused: 0, jobsStopped: 0, answers: 0, pictures: 0,
      jobsWaiting: this.d.governor.snapshot().queue.length, enginesStopped: engines, gpuBefore: before, gpuAfter: after };
    this.finishingDrain = false;
    if (this.state === 'draining') this.set('held', 'last job finished');
  }

  /** Resume: paused work continues first, then the queue in order. */
  resume() {
    return this.serial(async () => {
      this.set('open', 'resume');
      this.d.jobs.resumePaused();
      await new Promise(r => setImmediate(r));   // let paused work get back in line before the queue moves
      this.d.governor.setOpen(true);
      return this.state;
    });
  }
}
