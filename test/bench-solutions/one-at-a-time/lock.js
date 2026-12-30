export class Lock {
  constructor() { this.line = []; this.reading = 0; this.writing = false; this.idlers = []; }
  get waiting() { return this.line.length; }
  read(fn, o) { return this.ask('read', fn, o); }
  write(fn, o) { return this.ask('write', fn, o); }
  idle() { return new Promise(r => { this.idlers.push(r); this.rest(); }); }
  rest() { if (!this.line.length && !this.reading && !this.writing) for (const r of this.idlers.splice(0)) r(); }
  ask(kind, fn, { signal, timeout } = {}) {
    return new Promise((yes, no) => {
      if (signal?.aborted) { no(signal.reason); return; }
      let timer; const me = { kind }, clean = () => { clearTimeout(timer); signal?.removeEventListener('abort', gone); };
      const leave = why => { const i = this.line.indexOf(me); if (i < 0) return; this.line.splice(i, 1); clean(); no(why); this.next(); }, gone = () => leave(signal.reason);
      me.go = () => {
        clean(); if (kind === 'read') this.reading++; else this.writing = true;
        let p; try { p = Promise.resolve(fn()); } catch (e) { p = Promise.reject(e); }
        const over = () => { if (kind === 'read') this.reading--; else this.writing = false; this.next(); };
        p.then(v => { over(); yes(v); }, e => { over(); no(e); });
      };
      this.line.push(me); this.next();
      if (this.line.includes(me)) { signal?.addEventListener('abort', gone); if (timeout !== undefined) timer = setTimeout(() => leave(new Error('timeout')), timeout); }
    });
  }
  next() {
    while (this.line.length && !this.writing && (this.line[0].kind === 'read' || !this.reading)) this.line.shift().go();
    this.rest();
  }
}
