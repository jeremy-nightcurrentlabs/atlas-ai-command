// Looks whether the links from the built website to other sites still work, and writes a summary. It never fails because of another site.
//   node .github/scripts/links.mjs website/dist
// Links inside the website are checked by its builder.
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.argv[2]), OWN = 'https://atlasaicommand.com';
const where = new Map();
for (const f of fs.readdirSync(dist, { recursive: true }).map(String).filter(f => f.endsWith('.html')))
  for (const [, raw] of fs.readFileSync(path.join(dist, f), 'utf8').matchAll(/<a\s[^>]*?href="(https?:\/\/[^"]+)"/g)) {
    const u = raw.replace(/&amp;/g, '&').replace(/#.*/, '');
    // A form for a new report needs somebody who is signed in.
    if (u.startsWith(OWN) || /^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/new/.test(u)) continue;
    // The share links open a page to write on, and each names a page of this website. There are thousands of them.
    if (/[?&#]/.test(u) && u.includes(encodeURIComponent(OWN))) continue;
    if (!where.has(u)) where.set(u, new Set());
    where.get(u).add(f);
  }
if (!where.size) throw new Error(`No links to other sites were found in ${dist}. Was the website built?`);

const wait = ms => new Promise(r => setTimeout(r, ms));
async function ask(u, method) {
  try {
    const r = await fetch(u, { method, redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; link check)' } });
    await r.body?.cancel(); return r.status;
  } catch (e) { return e.cause?.code ?? e.name; }
}
async function look(u) {
  let s;
  for (let i = 0; i < 3; i++) {
    if (i) await wait(5000 * i);
    s = await ask(u, 'HEAD');
    if (!(s >= 200 && s < 300)) s = await ask(u, 'GET');   // some sites do not answer HEAD
    if ((s >= 200 && s < 300) || s === 404 || s === 410) break;
  }
  return s;
}
const todo = [...where.keys()].sort(), dead = [], unsure = [];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let u; (u = todo.shift());) { const s = await look(u); console.log(s, u); if (s === 404 || s === 410) dead.push([u, s]); else if (!(s >= 200 && s < 300)) unsure.push([u, s]); }
}));
const list = l => l.sort().map(([u, s]) => `- ${u} (${s}), on ${[...where.get(u)].sort().slice(0, 3).join(', ')}${where.get(u).size > 3 ? ` and ${where.get(u).size - 3} more` : ''}`).join('\n');
const text = `## Links to other sites\n\n${where.size} looked at: ${where.size - dead.length - unsure.length} work, ${dead.length} are dead, ${unsure.length} gave no clear answer.\n${dead.length ? `\n**Dead, please change them:**\n\n${list(dead)}\n` : ''}${unsure.length ? `\nNo clear answer. The site may be busy, or refuse programs:\n\n${list(unsure)}\n` : ''}`;
for (const [u, s] of dead) console.log(`::warning::Dead link (${s}): ${u}`);
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
