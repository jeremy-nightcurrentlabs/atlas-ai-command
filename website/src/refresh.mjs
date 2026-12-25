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
const get = async u => { const r = await fetch(u, { headers: u.startsWith('https://api.github.com/') ? headers : {} }); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r; };
const list = await (await get(`https://api.github.com/repos/${repo}/releases?per_page=20`)).json();
// A release counts once all of its files are there. While they are being uploaded, the one before it stays.
// Tags such as engines-1 and apt are not versions of Atlas.
const r = list.filter(x => !x.draft && /^v\d/.test(x.tag_name) && Object.values(FILES).every(end => x.assets.some(a => fits(a.name, end)))).reduce((m, x) => (!m || newer(x.tag_name, m.tag_name) ? x : m), null);
if (!r) throw new Error('No release with all of its files was found.');
// GitHub lists the fingerprint (SHA-256) of every file of a release. The build says so when one is missing.
const asset = end => { const a = r.assets.find(x => fits(x.name, end)); return a && { name: a.name, url: a.browser_download_url, size: a.size, sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest)?.[1] ?? null }; };
fs.writeFileSync(path.join(here, 'release.json'), JSON.stringify({ tag: r.tag_name, date: r.published_at.slice(0, 10), page: r.html_url, ...Object.fromEntries(Object.entries({ ...FILES, ...MAYBE }).map(([k, end]) => [k, asset(end)])) }, null, 2) + '\n');
fs.writeFileSync(path.join(here, 'CHANGELOG.md'), (await (await get(`https://raw.githubusercontent.com/${repo}/main/CHANGELOG.md`)).text()).replaceAll('](docs/', `](https://github.com/${repo}/blob/main/docs/`));
console.log('Newest release: ' + r.tag_name);
await Promise.all([fetchBadges(), fetchRating()]);
await import('./build.mjs');
