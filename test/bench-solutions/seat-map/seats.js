const rowName = i => (i < 26 ? '' : rowName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
const seats = plan => plan.split('\n').map((line, r) => { let n = 0; return { line, seats: [...line].flatMap((c, x) => (c === ' ' ? [] : [{ name: rowName(r) + ++n, r, x, free: c === '.' }])) }; });
export function find(plan, count) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('count');
  let best = null;
  for (const { line, seats: l } of seats(plan)) for (let i = 0; i + count <= l.length; i++) {
    const g = l.slice(i, i + count); if (!g.every(s => s.free) || g.at(-1).x - g[0].x !== count - 1) continue;
    const far = Math.abs(g[0].x + g.at(-1).x - (line.length - 1)); if (!best || far < best.far) best = { far, g };
  }
  return best && best.g.map(s => s.name);
}
export function take(plan, names) {
  const all = new Map(seats(plan).flatMap(r => r.seats).map(s => [s.name, s])), lines = plan.split('\n').map(l => [...l]);
  for (const n of names) { const s = all.get(n); if (!s) throw new Error('no seat: ' + n); if (!s.free) throw new Error('taken: ' + n); s.free = false; lines[s.r][s.x] = 'x'; }
  return lines.map(l => l.join('')).join('\n');
}
export const free = plan => [...plan].filter(c => c === '.').length;
