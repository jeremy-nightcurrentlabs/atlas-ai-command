// The line to a browser that Atlas started: two pipes that belong to this one process. Nothing listens on the network,
// so no other program and no web page can get hold of the browser this way. Messages end with a zero byte.
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';

type Waiting = { done(v: any): void; fail(e: Error): void; timer: NodeJS.Timeout };
const MOST = 64 * 1024 * 1024;      // one message; a picture of a page is far smaller

export class Line extends EventEmitter {
  private child: ChildProcess;
  private n = 0;
  private waiting = new Map<number, Waiting>();
  private parts: Buffer[] = [];
  private size = 0;
  open = true;
  constructor(exe: string, args: string[]) {
    super();
    this.child = spawn(exe, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: false });
    this.child.once('error', () => this.over()); this.child.once('exit', () => this.over());
    const from = this.child.stdio[4] as Readable, to = this.child.stdio[3] as Writable;
    from?.on('data', (b: Buffer) => this.take(b)); from?.on('error', () => this.over()); from?.on('close', () => this.over()); to?.on('error', () => this.over());
  }
  private over() {
    if (!this.open) return;
    this.open = false;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.fail(new Error('The browser was closed.')); }
    this.waiting.clear(); this.emit('closed');
  }
  private take(b: Buffer) {
    let at: number;
    while ((at = b.indexOf(0)) >= 0) {
      const text = Buffer.concat([...this.parts, b.subarray(0, at)]).toString('utf8');
      this.parts = []; this.size = 0; b = b.subarray(at + 1);
      let m: any; try { m = JSON.parse(text); } catch { continue; }
      const w = this.waiting.get(m.id);
      if (w) { this.waiting.delete(m.id); clearTimeout(w.timer); if (m.error) w.fail(new Error(String(m.error.message ?? 'The browser refused that.'))); else w.done(m.result ?? {}); }
      else if (m.method) this.emit('event', m.method, m.params ?? {}, m.sessionId ?? '');
    }
    if (b.length) { this.parts.push(b); this.size += b.length; if (this.size > MOST) this.end(); }
  }
  ask(method: string, params: Record<string, any> = {}, sessionId?: string, ms = 15_000): Promise<any> {
    if (!this.open) return Promise.reject(new Error('The browser was closed.'));
    return new Promise((done, fail) => {
      const id = ++this.n, timer = setTimeout(() => { this.waiting.delete(id); fail(new Error('The browser did not answer in time.')); }, ms);
      this.waiting.set(id, { done, fail, timer });
      (this.child.stdio[3] as Writable).write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
    });
  }
  /** Closes the browser: asked first, so that it can save its sign-ins, and ended when it does not. */
  async end() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const gone = new Promise<void>(done => { this.child.once('exit', () => done()); });
    void this.ask('Browser.close', {}, undefined, 3000).catch(() => { /* ended below */ });
    const timer = setTimeout(() => { this.child.kill(); }, 5000);
    await Promise.race([gone, new Promise(r => { setTimeout(r, 7000).unref(); })]); clearTimeout(timer);
  }
}
