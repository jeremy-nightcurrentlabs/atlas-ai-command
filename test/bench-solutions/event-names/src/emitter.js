const fits = (name, event) => name === event || name === '**' || (name.endsWith('.*') && event.startsWith(name.slice(0, -1)) && event.length > name.length - 1 && !event.slice(name.length - 1).includes('.'));
export class Emitter {
  constructor() { this.all = []; }
  on(name, fn) { this.all.push({ name, fn }); return () => this.off(name, fn); }
  once(name, fn) { this.all.push({ name, fn, once: true }); return () => this.off(name, fn); }
  off(name, fn) { const i = this.all.findIndex(l => l.name === name && l.fn === fn); if (i >= 0) this.all.splice(i, 1); }
  emit(name, ...values) {
    const list = this.all.filter(l => fits(l.name, name)), errors = [];
    this.all = this.all.filter(l => !(l.once && list.includes(l)));
    for (const l of list) { try { l.fn(...values, name); } catch (e) { errors.push(e); } }
    if (errors.length) throw errors[0];
    return list.length > 0;
  }
}
