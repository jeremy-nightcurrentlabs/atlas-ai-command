import { settle } from './settle.js';
export const report = trip => settle(trip).map(p => `${p.from} pays ${p.to} ${(p.amount / 100).toFixed(2)}`).join('\n') || 'Nobody owes anything.';
