function records(text) {
  const out = []; let row = [], field = '', quoted = false, was = false, line = 1, start = 1;
  const end = () => { row.push(was ? field : field.trim()); field = ''; was = false; };
  const close = () => { end(); if (row.length > 1 || row[0]) out.push({ line: start, row }); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') quoted = false; else { if (c === '\n') line++; field += c; } }
    else if (c === '"' && !field.trim()) { quoted = was = true; field = ''; }
    else if (c === ';') end();
    else if (c === '\n') { close(); start = ++line; }
    else if (c !== '\r') field += c;
  }
  close(); return out;
}
function priceOf(t) {
  const s = t.trim(); if (!/^\d[\d.,]*$/.test(s)) return null;
  const m = /^(.*)[.,](\d{1,2})$/.exec(s), n = Number(m ? `${m[1].replace(/[.,]/g, '')}.${m[2]}` : s.replace(/[.,]/g, '')); return Number.isNaN(n) ? null : n;
}
function list(text) {
  const [head, ...rest] = records(text), names = (head?.row ?? []).map(x => x.trim().toLowerCase()), at = {};
  for (const c of ['code', 'name', 'price']) { at[c] = names.indexOf(c); if (at[c] < 0) throw new Error('column: ' + c); }
  const out = new Map();
  for (const { line, row } of rest) { const price = priceOf(row[at.price] ?? ''); if (price === null) throw new Error(`line ${line}: price`); const code = (row[at.code] ?? '').trim(); out.set(code.toLowerCase(), { code, name: row[at.name] ?? '', price }); }
  return out;
}
export function compare(before, after) {
  const a = list(before), b = list(after);
  return {
    added: [...b].filter(([k]) => !a.has(k)).map(([, v]) => v), removed: [...a].filter(([k]) => !b.has(k)).map(([, v]) => v),
    changed: [...b].filter(([k, v]) => a.has(k) && a.get(k).price !== v.price).map(([k, v]) => { const from = a.get(k).price; return { code: v.code, name: v.name, from, to: v.price, percent: from ? Math.round((v.price - from) / from * 1000) / 10 : null }; }),
  };
}
