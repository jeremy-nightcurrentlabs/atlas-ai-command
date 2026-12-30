import { List } from './list.js';
import { Listeners } from './listeners.js';
const same = (a, b) => a.length === b.length && a.every((e, i) => e.id === b[i].id && e.name === b[i].name);
export class Editor {
  constructor({ steps = 100 } = {}) { Object.assign(this, { list: new List(), listeners: new Listeners(), steps, past: [], future: [], typing: null, deep: 0 }); }
  entries() { return this.list.entries.map(e => ({ ...e })); }
  onChange(fn) { return this.listeners.add(fn); }
  changed() { this.listeners.tell(this.entries()); }
  put(l) { this.list.entries = l.map(e => ({ ...e })); }
  step(fn, typing = null) {
    if (this.deep) return fn();
    const was = this.entries(), out = fn(); if (same(was, this.entries())) return out;
    if (typing !== null && this.typing === typing) { if (same(this.past.at(-1), this.entries())) { this.past.pop(); this.typing = null; } }
    else { this.past.push(was); if (this.past.length > this.steps) this.past.shift(); this.typing = typing; }
    this.future = []; this.changed(); return out;
  }
  pause() { this.typing = null; }
  group(fn) {
    if (this.deep) return fn();
    return this.step(() => { const was = this.entries(); this.deep++; try { return fn(); } catch (e) { this.put(was); throw e; } finally { this.deep--; } });
  }
  go(from, to) { this.typing = null; if (!from.length) return false; to.push(this.entries()); this.put(from.pop()); this.changed(); return true; }
  undo() { return this.go(this.past, this.future); }
  redo() { return this.go(this.future, this.past); }
  add(name, at) { return this.step(() => this.list.add(name, at)); }
  remove(id) { this.step(() => this.list.remove(id)); }
  move(id, to) { this.step(() => this.list.move(id, to)); }
  rename(id, name) { this.step(() => this.list.rename(id, name), id); }
}
