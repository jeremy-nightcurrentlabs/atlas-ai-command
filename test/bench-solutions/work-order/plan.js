function check(tasks) {
  const ids = tasks.map(t => t.id), twice = ids.find((x, i) => ids.indexOf(x) !== i); if (twice !== undefined) throw new Error('twice: ' + twice);
  for (const t of tasks) for (const n of t.needs ?? []) if (!ids.includes(n)) throw new Error('unknown: ' + n);
  const out = [], done = new Set();
  for (;;) { const t = tasks.find(x => !done.has(x.id) && (x.needs ?? []).every(n => done.has(n))); if (!t) break; done.add(t.id); out.push(t.id); }
  if (out.length < tasks.length) throw new Error('circle: ' + ids.filter(x => !done.has(x)).join(', '));
  return out;
}
export const order = check;
export function schedule(tasks, workers) {
  check(tasks);
  const free = Array(workers).fill(true), done = new Set(), begun = new Set(), out = []; let running = [], now = 0;
  while (done.size < tasks.length) {
    for (;;) {
      const w = free.indexOf(true), t = w < 0 ? null : tasks.find(x => !begun.has(x.id) && (x.needs ?? []).every(n => done.has(n))); if (!t) break;
      const e = { id: t.id, worker: w + 1, from: now, to: now + t.minutes }; out.push(e); begun.add(t.id);
      if (t.minutes) { free[w] = false; running.push(e); } else done.add(t.id);
    }
    if (!running.length) break;
    now = Math.min(...running.map(e => e.to));
    for (const e of running.filter(x => x.to === now)) { done.add(e.id); free[e.worker - 1] = true; }
    running = running.filter(e => e.to > now);
  }
  return { minutes: Math.max(0, ...out.map(e => e.to)), tasks: out };
}
