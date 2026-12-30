export class Cache {
  constructor({ max, ttl, now = Date.now }) { Object.assign(this, { max, ttl, now, map: new Map() }); }
  sweep() { for (const [k, e] of this.map) if (this.now() - e.at >= this.ttl) this.map.delete(k); }
  get size() { this.sweep(); return this.map.size; }
  has(key) { this.sweep(); return this.map.has(key); }
  get(key) {
    this.sweep(); const e = this.map.get(key); if (!e) return undefined;
    this.map.delete(key); this.map.set(key, e); return e.value;
  }
  set(key, value) {
    this.sweep(); this.map.delete(key); this.map.set(key, { value, at: this.now() });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
  delete(key) { this.sweep(); return this.map.delete(key); }
}
