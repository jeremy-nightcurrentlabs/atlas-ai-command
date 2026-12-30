export function visits(text, pauseMinutes = 30) {
  let skipped = 0; const all = [], out = [], open = new Map();
  for (const l of text.split(/\r?\n/)) {
    if (!l.trim()) continue;
    const m = /^\s*(\d{4}-\d\d-\d\dT\S+)\s+(\S+)\s+(\S+)\s+(\S.*?)\s*$/.exec(l), at = m ? Date.parse(m[1]) : NaN;
    if (Number.isNaN(at)) skipped++; else all.push({ at, person: m[2].toLowerCase(), what: m[3], page: m[4] });
  }
  for (const e of all.sort((a, b) => a.at - b.at)) {
    let v = open.get(e.person); if (v && e.at - v.to > pauseMinutes * 60000) { open.delete(e.person); v = undefined; }
    if (!v) { if (e.what === 'leave') continue; v = { person: e.person, from: e.at, to: e.at, pages: new Set() }; open.set(e.person, v); out.push(v); }
    v.to = e.at; if (e.what === 'open') v.pages.add(e.page); if (e.what === 'leave') open.delete(e.person);
  }
  const t = x => new Date(x).toISOString();
  return { visits: out.sort((a, b) => a.from - b.from || (a.person < b.person ? -1 : a.person > b.person ? 1 : 0)).map(v => ({ person: v.person, from: t(v.from), to: t(v.to), minutes: Math.floor((v.to - v.from) / 60000), pages: [...v.pages] })), skipped };
}
