export function merge(spans) {
  const out = [];
  for (const [from, to] of spans.filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}
export const isOpen = (spans, minute) => spans.some(([from, to]) => minute >= from && minute < to);
export const openMinutes = spans => merge(spans).reduce((sum, [from, to]) => sum + to - from, 0);
