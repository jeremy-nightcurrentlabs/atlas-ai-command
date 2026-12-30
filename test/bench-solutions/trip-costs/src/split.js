export function split(trip, expense) {
  const no = why => { throw new Error(`expense ${trip.expenses.indexOf(expense) + 1}: ${why}`); }, { amount, shares, exact = {} } = expense, group = expense.for ?? trip.people;
  for (const p of [expense.by, ...group, ...Object.keys(shares ?? {}), ...Object.keys(exact)]) if (!trip.people.includes(p)) no(`${p} is not on the trip`);
  const weight = shares ?? Object.fromEntries(group.filter(p => !(p in exact)).map(p => [p, 1])), who = trip.people.filter(p => weight[p] > 0), all = who.reduce((n, p) => n + weight[p], 0);
  const rest = amount - Object.values(exact).reduce((n, x) => n + x, 0); if (rest < 0) no('the exact amounts are more than it cost'); if (rest && !who.length) no('nobody is left to pay the rest');
  const out = { ...exact }; for (const p of who) out[p] = Math.floor(rest * weight[p] / all);
  let left = rest - who.reduce((n, p) => n + out[p], 0); for (const p of who) if (left-- > 0) out[p]++;
  return out;
}
