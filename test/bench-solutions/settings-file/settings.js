const fresh = () => Object.create(null), isBox = v => typeof v === 'object' && v !== null && !Array.isArray(v);
export function read(text) {
  const top = fresh(); let at = top;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim(), no = () => { throw new Error(`line ${i + 1}: cannot be read`); };
    if (!line || /^[#;]/.test(line)) return;
    const s = /^\[([^\]]*)\](?:\s+[#;].*)?$/.exec(line);
    if (s) { at = top; for (const p of s[1].split('.').map(x => x.trim())) { if (!p) no(); if (!(p in at)) at[p] = fresh(); at = at[p]; if (!isBox(at)) no(); } return; }
    const eq = line.indexOf('='); if (eq < 0 || line[0] === '[') no();
    let name = line.slice(0, eq).trim(), v = line.slice(eq + 1); const list = name.endsWith('[]'); if (list) name = name.slice(0, -2).trim(); if (!name) no();
    const whole = v.trim(); if (whole.startsWith('"')) { const m = /^"((?:[^"\\]|\\["\\n])*)"\s*(?:[#;].*)?$/.exec(whole); if (!m) no(); v = m[1].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c)); }
    else { v = v.replace(/\s[#;].*$/, '').trim(); v = /^(?:true|yes|on)$/i.test(v) ? true : /^(?:false|no|off)$/i.test(v) ? false : /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) ? Number(v) : v; }
    if (list) { if (!(name in at)) at[name] = []; if (!Array.isArray(at[name])) no(); at[name].push(v); }
    else { if (name in at && typeof at[name] === 'object') no(); at[name] = v; }
  });
  return top;
}
