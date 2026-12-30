const fresh = () => Object.create(null), isBox = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const plain = s => s.replace(/\+/g, ' ').replace(/(?:%[0-9a-f]{2})+/gi, m => { try { return decodeURIComponent(m); } catch { return m; } });
export function read(text) {
  const top = fresh();
  for (const piece of text.replace(/^\?/, '').split('&')) {
    if (!piece) continue;
    const eq = piece.indexOf('='), name = eq < 0 ? piece : piece.slice(0, eq), value = eq < 0 ? '' : plain(piece.slice(eq + 1));
    const m = /^([^[]*)((?:\[[^[\]]*\])*)$/.exec(name), path = m ? [m[1], ...[...m[2].matchAll(/\[([^\]]*)\]/g)].map(x => x[1])] : [name];
    const push = path.length > 1 && path.at(-1) === ''; if (push) path.pop();
    const keys = path.map(plain); let at = top;
    for (const k of keys.slice(0, -1)) { if (!isBox(at[k])) at[k] = fresh(); at = at[k]; }
    const k = keys.at(-1), had = at[k];
    if (push) { if (Array.isArray(had)) had.push(value); else at[k] = [value]; }
    else if (Array.isArray(had)) had.push(value); else if (typeof had === 'string') at[k] = [had, value]; else at[k] = value;
  }
  const lists = v => {
    if (!isBox(v)) return v;
    const keys = Object.keys(v); for (const k of keys) v[k] = lists(v[k]);
    return keys.length && keys.every(k => /^(?:0|[1-9]\d*)$/.test(k) && Number(k) < keys.length) ? keys.map((_, i) => v[i]) : v;
  };
  for (const k of Object.keys(top)) top[k] = lists(top[k]);
  return top;
}
export function write(data) {
  const out = [], enc = encodeURIComponent;
  const put = (name, v) => {
    if (v === undefined) return;
    if (Array.isArray(v)) { const deep = v.some(x => typeof x === 'object' && x !== null); v.forEach((x, i) => put(`${name}[${deep ? i : ''}]`, x)); }
    else if (isBox(v)) for (const [k, x] of Object.entries(v)) put(`${name}[${enc(k)}]`, x);
    else out.push(`${name}=${v === null ? '' : enc(String(v))}`);
  };
  for (const [k, v] of Object.entries(data)) put(enc(k), v);
  return out.join('&');
}
