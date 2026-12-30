import { feeFor } from './fees.js';
export const money = cents => (cents / 100).toFixed(2) + ' EUR';
export function statement(member, loans, settings) {
  const l = loans.map(x => ({ title: x.title, cents: feeFor(x, member, settings) })).filter(x => x.cents).sort((a, b) => b.cents - a.cents || a.title.localeCompare(b.title));
  return { member: member.name, lines: l.map(x => ({ title: x.title, fee: money(x.cents) })), total: money(l.reduce((n, x) => n + x.cents, 0)) };
}
