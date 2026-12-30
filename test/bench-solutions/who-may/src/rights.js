const hits = (list, action) => (list ?? []).some(r => r === '*' || r === action || (r.endsWith(':*') && action.startsWith(r.slice(0, -1))));
export function explain(roles, person, action) {
  const seen = [], add = l => { for (const n of l ?? []) if (Object.hasOwn(roles, n) && !seen.includes(n)) seen.push(n); };
  add(person.roles); for (let i = 0; i < seen.length; i++) add(roles[seen[i]].inherits);
  const no = seen.find(n => hits(roles[n].deny, action)); if (no) return { allowed: false, by: no };
  const yes = seen.find(n => hits(roles[n].allow, action)); return { allowed: !!yes, by: yes ?? null };
}
export const may = (roles, person, action) => explain(roles, person, action).allowed;
