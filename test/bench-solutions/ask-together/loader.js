export class Loader {
  constructor(fetchAll, { max = Infinity, keep = true } = {}) { Object.assign(this, { fetchAll, max, keep, kept: new Map(), line: new Map() }); }
  load(key) {
    const had = this.kept.get(key) ?? this.line.get(key)?.promise; if (had) return had;
    const q = Promise.withResolvers(); q.promise.catch(() => {});
    if (!this.line.size) setTimeout(() => this.go(), 0);
    this.line.set(key, q); if (this.keep) this.kept.set(key, q.promise);
    return q.promise;
  }
  async go() {
    const all = [...this.line]; this.line = new Map();
    for (let i = 0; i < all.length; i += this.max) this.ask(all.slice(i, i + this.max));
  }
  async ask(part) {
    const lose = (k, q, e) => { if (this.kept.get(k) === q.promise) this.kept.delete(k); q.reject(e); };
    try {
      const got = await this.fetchAll(part.map(([k]) => k)); if (!Array.isArray(got) || got.length !== part.length) throw new Error('wrong number of answers');
      part.forEach(([k, q], i) => (got[i] instanceof Error ? lose(k, q, got[i]) : q.resolve(got[i])));
    } catch (e) { for (const [k, q] of part) lose(k, q, e); }
  }
  loadAll(keys) { return Promise.all(keys.map(k => this.load(k).catch(e => e))); }
  forget(...key) { if (key.length) this.kept.delete(key[0]); else this.kept.clear(); }
  put(key, value) { if (!this.kept.has(key) && !this.line.has(key)) this.kept.set(key, Promise.resolve(value)); }
}
