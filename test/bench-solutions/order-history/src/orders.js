import { possible } from './rules.js';
import { prices } from './prices.js';
export function build(events) {
  const orders = {}, refused = [], ids = new Set();
  for (const e of events.filter(x => !ids.has(x.id) && ids.add(x.id)).sort((a, b) => a.at - b.at)) {
    const o = orders[e.order]; if (!possible(o, e)) { refused.push(e.id); continue; }
    if (e.type === 'placed') orders[e.order] = { state: 'placed', items: { ...e.items }, total: 0, paid: 0, refunded: 0 };
    else if (e.type === 'changed') { if (e.count > 0) o.items[e.item] = e.count; else delete o.items[e.item]; }
    else if (e.type === 'refunded') { o.refunded += e.amount; if (o.refunded === o.paid) o.state = 'refunded'; }
    else { if (e.type === 'paid') o.paid = o.total; if (e.type === 'cancelled') o.refunded = o.paid; o.state = e.type; }
    const now = orders[e.order]; now.total = Object.entries(now.items).reduce((n, [item, c]) => n + prices[item] * c, 0);
  }
  return { orders, refused };
}
