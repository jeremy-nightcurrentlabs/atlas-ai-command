const own = (o, k) => (o !== null && o !== undefined && Object.hasOwn(Object(o), k) ? o[k] : undefined);
const bad = why => { throw new Error('Template: ' + why); };
export function fill(template, data) {
  const parts = template.split(/(\{(?:#each [\w.]+|#if [\w.]+|#else|\/each|\/if|@n|\.|\w+(?:\.\w+)*)\})/), root = { kind: 'root', yes: [] }, stack = [root];
  for (const [i, p] of parts.entries()) {
    const top = stack.at(-1), list = top.no ?? top.yes;
    if (i % 2 === 0) { list.push({ kind: 'text', text: p }); continue; }
    const t = p.slice(1, -1), open = /^#(each|if) (.+)$/.exec(t);
    if (open) { const n = { kind: open[1], name: open[2], yes: [] }; list.push(n); stack.push(n); }
    else if (t === '#else') { if (top.kind !== 'if' || top.no) bad('else'); top.no = []; }
    else if (t[0] === '/') { if (top.kind !== t.slice(1)) bad(t); stack.pop(); }
    else list.push({ kind: 'name', name: t });
  }
  if (stack.length > 1) bad('not closed');
  const look = (name, scopes) => {
    if (name === '.') return scopes[0].item; if (name === '@n') return scopes[0].n;
    const [first, ...rest] = name.split('.'), s = scopes.find(x => own(x.item, first) !== undefined);
    return rest.reduce(own, s && own(s.item, first));
  };
  const show = (list, scopes) => list.map(n => {
    if (n.kind === 'text') return n.text;
    const v = look(n.name, scopes);
    if (n.kind === 'name') return String(v ?? '');
    if (n.kind === 'each') return Array.isArray(v) ? v.map((item, i) => show(n.yes, [{ item, n: i + 1 }, ...scopes])).join('') : '';
    return show((Array.isArray(v) ? v.length : v) ? n.yes : n.no ?? [], scopes);
  }).join('');
  return show(root.yes, [{ item: data }]);
}
