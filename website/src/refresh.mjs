// Fetches the newest release, Atlas's own changelog and the badges, then builds the site. Run it after each new version of Atlas:   node src/refresh.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newer } from './version.mjs';
import { FILES, MAYBE, fits } from './files.mjs';
import { fetchBadges } from './badges.mjs';
import { fetchRating } from './rating.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = 'jeremy-nightcurrentlabs/atlas-ai-command';
// GITHUB_TOKEN is not needed. GitHub answers more often in an hour with one.
const headers = { 'User-Agent': 'atlas-website', ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) };
// A server that is busy for a moment (5xx) or a broken line is asked again: 4 times in all, after 2, 6 and 18 seconds.
const get = async (u, wait = 2) => {
  const r = await fetch(u, { headers: u.startsWith('https://api.github.com/') ? headers : {} }).catch(e => ({ ok: false, status: e.cause?.code ?? e.message }));
  if (r.ok) return r;
  if (r.status < 500 || wait > 18) throw new Error(`${u} answered ${r.status}`);
  await new Promise(done => { setTimeout(done, wait * 1000); });
  return get(u, wait * 3);
};
const list = await (await get(`https://api.github.com/repos/${repo}/releases?per_page=100`)).json();
// A release counts once all of its files are there. While they are being uploaded, the one before it stays.
// Tags such as engines-1 and apt are not versions of Atlas.
const r = list.filter(x => !x.draft && /^v\d/.test(x.tag_name) && Object.values(FILES).every(end => x.assets.some(a => fits(a.name, end)))).reduce((m, x) => (!m || newer(x.tag_name, m.tag_name) ? x : m), null);
if (!r) throw new Error('No release with all of its files was found.');
// GitHub lists the fingerprint (SHA-256) of every file of a release. The build says so when one is missing.
const asset = end => { const a = r.assets.find(x => fits(x.name, end)); return a && { name: a.name, url: a.browser_download_url, size: a.size, sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest)?.[1] ?? null }; };
fs.writeFileSync(path.join(here, 'release.json'), JSON.stringify({ tag: r.tag_name, date: r.published_at.slice(0, 10), page: r.html_url, ...Object.fromEntries(Object.entries({ ...FILES, ...MAYBE }).map(([k, end]) => [k, asset(end)])) }, null, 2) + '\n');
// Every version before it, with the files that it has, for the page with older versions. The first betas came for fewer systems.
const ends = Object.entries({ ...FILES, ...MAYBE }), before = list.filter(x => !x.draft && /^v\d/.test(x.tag_name) && newer(r.tag_name, x.tag_name)).sort((a, b) => (newer(a.tag_name, b.tag_name) ? -1 : 1));
fs.writeFileSync(path.join(here, 'older.json'), JSON.stringify(before.map(x => ({ tag: x.tag_name, date: x.published_at.slice(0, 10), page: x.html_url, files: Object.fromEntries(ends.flatMap(([k, end]) => { const a = x.assets.find(f => fits(f.name, end)); return a ? [[k, { url: a.browser_download_url, size: a.size }]] : []; })) })), null, 1) + '\n');
fs.writeFileSync(path.join(here, 'CHANGELOG.md'), (await (await get(`https://raw.githubusercontent.com/${repo}/main/CHANGELOG.md`)).text()).replaceAll('](docs/', `](https://github.com/${repo}/blob/main/docs/`));
console.log('Newest release: ' + r.tag_name);
await Promise.all([fetchBadges(), fetchRating()]);
await import('./build.mjs');
