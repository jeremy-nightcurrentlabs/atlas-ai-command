export class List {
  constructor() { this.entries = []; this.next = 1; }
  add(name, at = this.entries.length) { const entry = { id: this.next++, name }; this.entries.splice(at, 0, entry); return entry.id; }
  remove(id) { this.entries.splice(this.indexOf(id), 1); }
  move(id, to) { const [entry] = this.entries.splice(this.indexOf(id), 1); this.entries.splice(to, 0, entry); }
  rename(id, name) { this.entries[this.indexOf(id)].name = name; }
  indexOf(id) { const i = this.entries.findIndex(e => e.id === id); if (i < 0) throw new Error('no such entry'); return i; }
}
