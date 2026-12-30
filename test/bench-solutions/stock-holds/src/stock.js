const good = n => { if (!Number.isInteger(n) || n < 1) throw new Error('bad count'); };
export class Stock {
  constructor() { this.items = new Map(); this.held = new Map(); this.next = 1; }
  add(item, count) { good(count); this.items.set(item, this.count(item) + count); return this.count(item); }
  count(item) { return this.items.get(item) ?? 0; }
  available(item) { return [...this.held.values()].reduce((n, h) => (h.item === item ? n - h.count : n), this.count(item)); }
  take(item, count) {
    good(count); if (this.available(item) < count) throw new Error('not enough');
    this.items.set(item, this.count(item) - count); return this.count(item);
  }
  hold(item, count, who) {
    good(count); if (this.available(item) < count) throw new Error('not enough');
    const id = 'h' + this.next++; this.held.set(id, { item, count, who }); return id;
  }
  release(id) { return this.held.delete(id); }
  collect(id) { const h = this.held.get(id); if (!h) return false; this.held.delete(id); this.items.set(h.item, this.count(h.item) - h.count); return true; }
  holds(who) { return [...this.held].filter(([, h]) => h.who === who).map(([id, h]) => ({ id, item: h.item, count: h.count })); }
  list() { return [...this.items].filter(([, n]) => n > 0).map(([item, count]) => ({ item, count })); }
}
