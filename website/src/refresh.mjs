// Fetches the newest release and Atlas's own changelog, then builds the site. Run it after each new version of Atlas:   node src/refresh.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newer } from './version.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = 'jeremy-nightcurrentlabs/atlas-ai-command';
// GITHUB_TOKEN is not needed. GitHub answers more often in an hour with one.
const headers = { 'User-Agent': 'atlas-website', ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {}) };
const get = async u => { const r = await fetch(u, { headers: u.startsWith('https://api.github.com/') ? headers : {} }); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return r; };
const list = await (await get(`https://api.github.com/repos/${repo}/releases?per_page=20`)).json();
const r = list.filter(x => !x.draft && x.assets.some(a => a.name.endsWith('.exe'))).reduce((m, x) => (!m || newer(x.tag_name, m.tag_name) ? x : m), null);
if (!r) throw new Error('No release with downloads was found.');
// GitHub lists the fingerprint (SHA-256) of every file of a release.
const asset = end => { const a = r.assets.find(x => x.name.endsWith(end)); return a ? { name: a.name, url: a.browser_download_url, size: a.size, sha256: /^sha256:([0-9a-f]{64})$/.exec(a.digest)?.[1] ?? null } : null; };
fs.writeFileSync(path.join(here, 'release.json'), JSON.stringify({ tag: r.tag_name, date: r.published_at.slice(0, 10), page: r.html_url, exe: asset('.exe'), deb: asset('.deb'), appimage: asset('.AppImage'), sums: asset('SHA256SUMS.txt') }, null, 2) + '\n');
fs.writeFileSync(path.join(here, 'CHANGELOG.md'), await (await get(`https://raw.githubusercontent.com/${repo}/main/CHANGELOG.md`)).text());
console.log('Newest release: ' + r.tag_name);
await import('./build.mjs');
