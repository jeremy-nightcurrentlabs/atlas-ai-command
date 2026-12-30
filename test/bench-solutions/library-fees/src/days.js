const DAY = 86400000, at = d => Date.parse(d + 'T00:00:00Z');
export function daysLate(due, back, closed = []) {
  let n = 0;
  for (let t = at(due) + DAY; t <= at(back); t += DAY) { const d = new Date(t); if (d.getUTCDay() !== 0 && !closed.includes(d.toISOString().slice(0, 10))) n++; }
  return n;
}
export function ageOn(born, day) { return Number(day.slice(0, 4)) - Number(born.slice(0, 4)) - (day.slice(5) < born.slice(5) ? 1 : 0); }
