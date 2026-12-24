// Builds the website into dist/. No packages are needed:   node src/build.mjs
// Pages are in content/, one HTML fragment each, with a JSON header in a comment. See BRIEF.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p) => path.join(root, ...p);
const SITE = 'https://atlasaicommand.com', REPO = 'https://github.com/jeremy-nightcurrentlabs/atlas-ai-command';
const read = f => fs.readFileSync(at(f), 'utf8'), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const release = JSON.parse(read('src/release.json')), problems = [];
for (const k of ['exe', 'deb', 'appimage', 'sums']) release[k + 'Url'] = release[k]?.url ?? release.page;
fs.rmSync(at('dist'), { recursive: true, force: true }); fs.mkdirSync(at('dist'), { recursive: true });
fs.cpSync(at('assets'), at('dist/assets'), { recursive: true });

export const newer = (a, b) => { const k = v => v.replace(/^v/, '').split(/[.-]/).map(x => (/^\d+$/.test(x) ? +x : x === 'beta' ? -1 : 0)); const x = k(a), y = k(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; } return false; };

const STATE = {
  real: ['real', 'Tried on real hardware', 'Used with real models on a real graphics card.'],
  works: ['real', 'Working', 'Working, and covered by automatic tests.'],
  partly: ['partly', 'Partly tried', 'Some of it was tried for real, and some only with stand-ins.'],
  standin: ['standin', 'Tested with stand-ins', 'Built and tested with stand-ins. Nobody has tried it for real yet.'],
  planned: ['planned', 'Planned', 'Not built yet.'],
};
const GROUPS = [['start', 'Getting started'], ['make', 'Making things'], ['share', 'Sharing'], ['care', 'Staying in charge']];

const files = [];
(function walk(d) { for (const f of fs.readdirSync(at('content', d), { withFileTypes: true })) f.isDirectory() ? walk(path.posix.join(d, f.name)) : f.name.endsWith('.html') && files.push(path.posix.join(d, f.name)); })('');
const pages = files.map(f => {
  const raw = read('content/' + f), m = /^<!--(\{[\s\S]*?\})-->\s*/.exec(raw);
  if (!m) throw new Error(f + ': the JSON header is missing');
  let meta; try { meta = JSON.parse(m[1]); } catch (e) { throw new Error(f + ': ' + e.message); }
  for (const k of ['title', 'description']) if (!meta[k]) problems.push(`${f}: no ${k}`);
  return { url: '/' + f, ...meta, body: raw.slice(m[0].length) };
});
const guides = GROUPS.flatMap(([g]) => pages.filter(p => p.url.startsWith('/guides/') && p.group === g).sort((a, b) => a.order - b.order));

// The changelog is Atlas's own, copied to src/CHANGELOG.md by src/refresh.mjs.
const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>').replace(/\[(.+?)\]\((https:.+?)\)/g, '<a href="$2">$1</a>');
const changes = () => read('src/CHANGELOG.md').split(/^## /m).slice(1).map(s => {
  const [head, ...rest] = s.split('\n'), [v, date] = [head.replace(/\s*\(.*/, ''), /\((.*)\)/.exec(head)?.[1]];
  const items = rest.join('\n').split(/^- /m).slice(1).map(x => `<li>${inline(x.trim().replace(/\n\s*/g, ' '))}</li>`).join('');
  return v === 'Next' ? `<h2 id="next">Coming next</h2><p>Finished, and not in a download yet.</p><ul>${items}</ul>` : `<h2 id="v${v.replace(/\W/g, '-')}">${v}</h2><p>${date ?? ''} <span data-unreleased="${v}"${newer(v, release.tag) ? '' : ' hidden'}>Not on the releases page yet.</span></p><ul>${items}</ul>`;
}).join('\n');

function fill(p) {
  let s = p.body
    .replace(/\{\{state:(\w+)\}\}/g, (_, k) => { const x = STATE[k]; if (!x) { problems.push(`${p.url}: unknown state ${k}`); return ''; } return `<span class="state ${x[0]}" title="${x[2]}">${x[1]}</span>`; })
    .replace(/\{\{since:([\w.-]+)\}\}/g, (_, v) => `<span class="since" data-since="${v}"${newer(v, release.tag) ? '' : ' hidden'}>Comes with ${v.replace('0.1.0-beta.', 'beta ')}</span>`)
    .replace(/\{\{shot:([\w-]+)\|([^|}]+)(?:\|([^}]+))?\}\}/g, (_, n, alt, cap) => {
      for (const t of ['night', 'day']) if (!fs.existsSync(at(`assets/shots/${n}-${t}.webp`))) problems.push(`${p.url}: no picture ${n}-${t}.webp`);
      const size = SIZES[n] ?? [1360, 850];
      return `<figure class="shot"><a href="/assets/shots/${n}-night.webp"><picture><source srcset="/assets/shots/${n}-day.webp" media="(prefers-color-scheme: light)"><img src="/assets/shots/${n}-night.webp" alt="${esc(alt)}" width="${size[0]}" height="${size[1]}" loading="lazy"></picture></a>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`;
    })
    .replace(/\{\{release\.(\w+)\}\}/g, (_, k) => esc(k === 'tag' ? release.tag.replace(/^v/, '') : release[k]))
    .replace('{{changelog}}', changes)
    .replace('{{guides}}', () => GROUPS.map(([g, name]) => `<section><h2 id="${g}">${name}</h2><ul class="guide-list">${guides.filter(x => x.group === g).map(x => `<li><a href="${x.url}">${esc(x.nav ?? x.title)}</a><p>${esc(x.description)}</p></li>`).join('')}</ul></section>`).join(''))
    .replace(/<pre>/g, '<pre tabindex="0">');
  if (/\{\{/.test(s)) problems.push(`${p.url}: a {{…}} was not understood: ${/\{\{.{0,40}/.exec(s)[0]}`);
  return s;
}
const SIZES = fs.existsSync(at('src/sizes.json')) ? JSON.parse(read('src/sizes.json')) : {};

const NAV = [['/features.html', 'Features'], ['/guides/index.html', 'Guides'], ['/safety.html', 'Safety'], ['/tested.html', 'What is tested'], ['/faq.html', 'Questions']];
const logo = `<a class="logo" href="/index.html" aria-label="Atlas AI Command, front page"><picture><source srcset="/assets/brand/logo-full-day.svg" media="(prefers-color-scheme: light)"><img src="/assets/brand/logo-full.svg" alt="Atlas AI Command" width="160" height="38"></picture></a>`;

function guideShell(p, body) {
  const i = guides.indexOf(p), prev = guides[i - 1], next = guides[i + 1];
  const list = GROUPS.map(([g, name]) => `<h2>${name}</h2><ul>${guides.filter(x => x.group === g).map(x => `<li><a href="${x.url}"${x === p ? ' aria-current="page"' : ''}>${esc(x.nav ?? x.title)}</a></li>`).join('')}</ul>`).join('');
  const toc = [...body.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g)].map(m => `<li><a href="#${m[1]}">${m[2].replace(/<span class="(?:state|since)[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, '').trim()}</a></li>`).join('');
  return `<div class="wrap docs"><details class="side" open><summary>All guides</summary><nav aria-label="Guides">${list}</nav></details>
<article class="prose"><h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead ?? p.description)}</p>${toc ? `<nav class="toc" aria-label="On this page"><strong>On this page</strong><ul>${toc}</ul></nav>` : ''}
${body}
<nav class="pager" aria-label="Next and previous guide">${prev ? `<a href="${prev.url}"><span>Before this</span>${esc(prev.nav ?? prev.title)}</a>` : '<i></i>'}${next ? `<a href="${next.url}"><span>Next</span>${esc(next.nav ?? next.title)}</a>` : ''}</nav></article></div>`;
}

function render(p) {
  let body = fill(p);
  if (guides.includes(p)) body = guideShell(p, body);
  else if (p.layout !== 'wide') body = `<div class="wrap"><article class="prose page"><h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead ?? p.description)}</p>${body}</article></div>`;
  const title = p.url === '/index.html' ? 'Atlas AI Command: your own AI on your own computer' : `${p.title} | Atlas AI Command`, canon = SITE + p.url.replace(/index\.html$/, '');
  const here = u => p.url === u || (u === '/guides/index.html' && p.url.startsWith('/guides/')) ? ' aria-current="page"' : '';
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${canon}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Atlas AI Command"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${canon}"><meta property="og:image" content="${SITE}/assets/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Atlas AI Command">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#060a15" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#ebe4d4" media="(prefers-color-scheme: light)">
<link rel="icon" href="/assets/brand/app-icon-small.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/brand/app-icon-256.png">
<link rel="preload" href="/assets/fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css">
<script src="/assets/site.js" defer></script>
</head>
<body data-release="${esc(release.tag)}">
<a class="skip" href="#main">Skip to the text</a>
<header class="top"><div class="wrap">${logo}<button class="menu" type="button" aria-expanded="false" aria-controls="nav">Menu</button><nav id="nav" aria-label="Main"><ul>${NAV.map(([u, n]) => `<li><a href="${u}"${here(u)}>${n}</a></li>`).join('')}<li><a class="btn primary" href="/download.html"${here('/download.html')}>Download</a></li></ul></nav></div></header>
<main id="main">${body}</main>
<footer><div class="wrap"><div class="foot-brand">${logo}<p>Free and open source under the MIT license. In beta.</p></div>
<nav aria-label="More pages"><ul><li><a href="/download.html">Download</a></li><li><a href="/features.html">Features</a></li><li><a href="/guides/index.html">Guides</a></li><li><a href="/changelog.html">What changed</a></li></ul><ul><li><a href="/safety.html">Safety and privacy</a></li><li><a href="/tested.html">What is tested</a></li><li><a href="/faq.html">Questions</a></li><li><a href="/papers.html">How it works</a></li></ul><ul><li><a href="${REPO}">Source code on GitHub</a></li><li><a href="${REPO}/issues">Report a problem</a></li><li><a href="${REPO}/security">Report a security problem</a></li></ul></nav>
<p class="small">© 2026 NightCurrent Labs LLC. Atlas AI Command is an independent project and is not affiliated with the projects or companies named on this site. The pictures show made-up people, PCs and projects. This site has no cookies and no trackers. Your browser asks GitHub which version of Atlas is the newest.</p></div></footer>
</body>
</html>`;
  const up = '../'.repeat(p.url.split('/').length - 2);
  // Every address is made relative, so that the site works at the top of a domain, in a folder, and in a preview. The 404 page can be shown anywhere, so it keeps full addresses.
  return p.url === '/404.html' ? html : html.replace(/(href|src|srcset)="\/(?!\/)/g, `$1="${up}`);
}

const out = new Map(pages.map(p => [p.url, render(p)]));
for (const [u, h] of out) { fs.mkdirSync(path.dirname(at('dist' + u)), { recursive: true }); fs.writeFileSync(at('dist' + u), h); }
const listed = pages.filter(p => p.url !== '/404.html');
fs.writeFileSync(at('dist/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${listed.map(p => `<url><loc>${SITE}${p.url.replace(/index\.html$/, '')}</loc></url>`).join('')}</urlset>\n`);
fs.writeFileSync(at('dist/robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);

// Checks: links, anchors, pictures, headings and words.
const ids = new Map([...out].map(([u, h]) => { const l = [...h.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]); for (const x of new Set(l)) if (l.filter(y => y === x).length > 1) problems.push(`${u}: the id "${x}" is there twice`); return [u, new Set(l)]; }));
for (const [u, h] of out) {
  for (const [, href] of h.matchAll(/(?:href|src|srcset)="([^"]+)"/g)) {
    if (/^(https?:|mailto:)/.test(href)) continue;
    const t = new URL(href, 'http://x' + u), f = decodeURIComponent(t.pathname);
    if (!fs.existsSync(at('dist' + f)) || f.endsWith('/')) problems.push(`${u}: broken link ${href}`);
    else if (t.hash && ids.has(f) && !ids.get(f).has(t.hash.slice(1))) problems.push(`${u}: no such place ${href}`);
  }
  const main = /<main[\s\S]*<\/main>/.exec(h)[0];
  for (const m of main.matchAll(/<img (?![^>]*alt=)[^>]*>/g)) problems.push(`${u}: a picture has no alt text`);
  if ((main.match(/<h1/g) ?? []).length !== 1) problems.push(`${u}: must have exactly one h1`);
  if (/—|–/.test(main) && u !== '/changelog.html') problems.push(`${u}: a long dash: ${/.{0,30}[—–].{0,20}/.exec(main)[0]}`);
}
for (const x of problems) console.log('PROBLEM ' + x);
console.log(`${out.size} pages, ${problems.length} problems`);
if (problems.length && process.argv.includes('--strict')) process.exit(1);
