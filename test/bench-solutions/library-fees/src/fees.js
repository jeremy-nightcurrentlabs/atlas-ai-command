import { ageOn, daysLate } from './days.js';
export function feeFor(loan, member, settings) {
  const n = daysLate(loan.due, loan.back, settings.closed); if (n <= settings.grace || ageOn(member.born, loan.back) < 14) return 0;
  return Math.min(settings.most, n * (Object.hasOwn(settings.perDay, loan.kind) ? settings.perDay[loan.kind] : settings.perDay.other));
}
