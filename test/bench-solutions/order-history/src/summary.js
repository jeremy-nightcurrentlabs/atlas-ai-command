import { build } from './orders.js';
export function summary(events) {
  const states = {}; let income = 0;
  for (const o of Object.values(build(events).orders)) { states[o.state] = (states[o.state] ?? 0) + 1; income += o.paid - o.refunded; }
  return { states, income };
}
