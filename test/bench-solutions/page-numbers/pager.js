const near = (total, perPage, current) => { const last = Math.max(1, Math.ceil(total / perPage)); return { last, now: Math.min(last, Math.max(1, current)) }; };
export function pages(total, perPage, current, around = 1) {
  const { last, now } = near(total, perPage, current), show = [];
  for (let p = 1; p <= last; p++) if (p === 1 || p === last || Math.abs(p - now) <= around) show.push(p);
  return show.flatMap((p, i) => { const gap = i ? p - show[i - 1] : 1; return gap === 1 ? [p] : gap === 2 ? [p - 1, p] : ['...', p]; });
}
export function slice(total, perPage, current) {
  if (!total) return { from: 0, to: 0 };
  const { now } = near(total, perPage, current); return { from: (now - 1) * perPage + 1, to: Math.min(total, now * perPage) };
}
