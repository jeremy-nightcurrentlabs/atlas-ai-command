const UNITS = [['d', 86400, /^(?:d|days?)$/], ['h', 3600, /^(?:h|hours?)$/], ['m', 60, /^(?:m|min|minutes?)$/], ['s', 1, /^(?:s|sec|seconds?)$/]];
const no = () => { throw new Error('not a duration'); };
export function parse(text) {
  const t = String(text).trim().toLowerCase(), clock = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(t);
  if (clock) return clock[1] * 3600 + clock[2] * 60 + Number(clock[3] ?? 0);
  if (/^\d+(?:\.\d+)?$/.test(t)) return Math.round(t * 60);
  if (!/^\d+(?:\.\d+)?\s*[a-z]+(?:[\s,]*\d+(?:\.\d+)?\s*[a-z]+)*$/.test(t)) no();
  let last = -1, sum = 0;
  for (const [, n, u] of t.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/g)) { const i = UNITS.findIndex(x => x[2].test(u)); if (i <= last) no(); last = i; sum += n * UNITS[i][1]; }
  return Math.round(sum);
}
export function format(seconds, parts = 2) {
  let left = Math.floor(seconds); const first = UNITS.findIndex(u => left >= u[1]); if (first < 0) return '0s';
  const out = []; for (const [name, size] of UNITS.slice(first, first + parts)) { const n = Math.floor(left / size); left -= n * size; if (n) out.push(n + name); }
  return out.join(' ');
}
