export const from = { changed: ['placed'], paid: ['placed'], shipped: ['paid'], refunded: ['paid', 'shipped'], cancelled: ['placed', 'paid'] };
export function possible(order, e) {
  if (e.type === 'placed') return !order;
  if (!order || !from[e.type]?.includes(order.state)) return false;
  if (e.type === 'paid') return Object.keys(order.items).length > 0;
  return e.type !== 'refunded' || (e.amount > 0 && order.refunded + e.amount <= order.paid);
}
