const NUM = '(?:0|[1-9]\\d*)', V = new RegExp(`^(${NUM})\\.(${NUM})\\.(${NUM})(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`);
const read = t => { const m = V.exec(t); if (!m) throw new TypeError('not a version: ' + t); return { n: m.slice(1, 4).map(Number), pre: m[4]?.split('.') }; };
const sign = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const piece = (a, b) => { const x = /^\d+$/.test(a), y = /^\d+$/.test(b); return x && y ? sign(Number(a), Number(b)) : x ? -1 : y ? 1 : sign(a, b); };
const cmp = (a, b) => {
  for (let i = 0; i < 3; i++) if (a.n[i] !== b.n[i]) return sign(a.n[i], b.n[i]);
  if (!a.pre || !b.pre) return a.pre ? -1 : b.pre ? 1 : 0;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) { const c = piece(a.pre[i], b.pre[i]); if (c) return c; }
  return sign(a.pre.length, b.pre.length);
};
export const compare = (a, b) => cmp(read(a), read(b));
const condition = t => {
  if (t === '*') return { ok: () => true };
  const [, op, rest] = /^(>=|<=|>|<|=|\^|~)?(.*)$/.exec(t), v = read(rest), below = n => ({ n });
  if (op === '^' || op === '~') {
    const at = op === '~' ? 1 : v.n[0] ? 0 : v.n[1] ? 1 : 2, top = below(v.n.map((x, i) => (i < at ? x : i === at ? x + 1 : 0)));
    return { v, ok: x => cmp(x, v) >= 0 && cmp(x, top) < 0 };
  }
  return { v, ok: x => { const c = cmp(x, v); return op === '>' ? c > 0 : op === '>=' ? c >= 0 : op === '<' ? c < 0 : op === '<=' ? c <= 0 : c === 0; } };
};
export function fits(version, range) {
  const x = read(version), groups = range.split('||').map(g => { const l = g.trim().split(/\s+/).filter(Boolean); if (!l.length) throw new TypeError('not a range'); return l.map(condition); });
  return groups.some(g => g.every(c => c.ok(x)) && (!x.pre || g.some(c => c.v?.pre && c.v.n.join() === x.n.join())));
}
export const best = (list, range) => list.filter(v => fits(v, range)).reduce((a, b) => (a === null || compare(b, a) > 0 ? b : a), null);
