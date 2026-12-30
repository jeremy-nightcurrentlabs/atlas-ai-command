import { split } from './split.js';
export function balances(trip) {
  const out = Object.fromEntries(trip.people.map(p => [p, 0]));
  for (const e of trip.expenses) { const parts = split(trip, e); out[e.by] += e.amount; for (const [p, x] of Object.entries(parts)) out[p] -= x; }
  for (const { from, to, amount } of trip.payments ?? []) { out[from] += amount; out[to] -= amount; }
  return out;
}
