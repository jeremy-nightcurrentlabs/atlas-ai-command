import { balances } from './balance.js';
export function settle(trip) {
  const b = balances(trip), out = [], pick = sign => trip.people.reduce((a, p) => (b[p] * sign > b[a] * sign ? p : a), trip.people[0]);
  for (;;) { const from = pick(-1), to = pick(1), amount = Math.min(-b[from], b[to]); if (!(amount > 0)) return out; b[from] += amount; b[to] -= amount; out.push({ from, to, amount }); }
}
