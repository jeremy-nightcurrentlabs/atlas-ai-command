// Builds the website into dist/, or into the folder after --out. No packages are needed:   node src/build.mjs
// Pages are in content/, one HTML fragment each, with a JSON header in a comment. See BRIEF.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { newer } from './version.mjs';
import { schema } from './schema.mjs';
import { header, sharePanel, langPanel, shareEnd, JS_STRINGS } from './top.mjs';
import { markdown, plain } from './text.mjs';
import { models } from './models.mjs';
import { badgeRow } from './badges.mjs';
import { FILES, MAYBE } from './files.mjs';
import { rating, RATING } from './rating.mjs';
import { LANGS, pageIn, number, wrong, load, save, screenWords } from './i18n.mjs';

const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), OUT = path.resolve(arg('--out') ?? path.join(root, 'dist'));
const at = (...p) => { const f = path.join(...p); return /^dist(?:[\\/]|$)/.test(f) ? path.join(OUT, f.slice(5)) : path.join(root, f); };
const SITE = 'https://atlasaicommand.com', REPO = 'https://github.com/jeremy-nightcurrentlabs/atlas-ai-command';
const read = f => fs.readFileSync(at(f), 'utf8'), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const release = JSON.parse(read('src/release.json')), problems = [];
for (const k of Object.keys({ ...FILES, ...MAYBE })) { release[k + 'Url'] = release[k]?.url ?? release.page; release[k + 'Hash'] = release[k]?.sha256 ?? ''; if ((release[k] || FILES[k]) && !/^[0-9a-f]{64}$/.test(release[k + 'Hash'])) problems.push(`release.json: no fingerprint for ${k}`); }
// The folder is emptied first, so it must not be one with something else in it.
if ((root + path.sep).startsWith(OUT.replace(/[\\/]$/, '') + path.sep) || (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !fs.existsSync(at('dist/assets')))) throw new Error(`${OUT} is not a folder that this builder made. Choose an empty one.`);
fs.rmSync(at('dist'), { recursive: true, force: true }); fs.mkdirSync(at('dist'), { recursive: true });
fs.cpSync(at('assets'), at('dist/assets'), { recursive: true });
// The remarks and the space at the start of a line stay at home. No text in site.js goes over more than one line.
for (const [f, remarks] of [['site.css', /\/\*[\s\S]*?\*\//g], ['site.js', /^[ \t]*\/\/.*$/gm]]) fs.writeFileSync(at('dist/assets', f), read('assets/' + f).replace(remarks, '').replace(/^\s+/gm, ''));

const STATE = {
  real: ['real', 'Tried on real hardware', 'Used with real models on a real graphics card.'],
  works: ['real', 'Working', 'Working, and covered by automatic tests.'],
  partly: ['partly', 'Partly tried', 'Some of it was tried for real, and some only with stand-ins.'],
  standin: ['standin', 'Tested with stand-ins', 'Built and tested with stand-ins. Nobody has tried it for real yet.'],
  planned: ['planned', 'Planned', 'Not built yet.'],
};
const GROUPS = [['start', 'Getting started'], ['make', 'Making things'], ['share', 'Sharing'], ['care', 'Staying in charge']];
// The name of a button or a screen as Atlas shows it in the language of the page.
const own = {}, labelIn = l => name => (l.up ? (own[l.code] ??= screenWords(l.code))[name] : null);

const files = [];
(function walk(d) { for (const f of fs.readdirSync(at('content', d), { withFileTypes: true })) f.isDirectory() ? walk(path.posix.join(d, f.name)) : f.name.endsWith('.html') && files.push(path.posix.join(d, f.name)); })('');
const pages = files.map(f => {
  const raw = read('content/' + f), m = /^<!--(\{[\s\S]*?\})-->\s*/.exec(raw);
  if (!m) throw new Error(f + ': the JSON header is missing');
  let meta; try { meta = JSON.parse(m[1]); } catch (e) { throw new Error(f + ': ' + e.message); }
  for (const k of ['title', 'description']) if (!meta[k]) problems.push(`${f}: no ${k}`);
  return { url: '/' + f, ...meta, file: f, body: raw.slice(m[0].length) };
});
const guides = GROUPS.flatMap(([g]) => pages.filter(p => p.url.startsWith('/guides/') && p.group === g).sort((a, b) => a.order - b.order));

// Pages that answer one question that people type into a search engine. They are in content/answers/, and answers/index.html lists them in these groups.
const TOPICS = [['begin', 'Starting with AI on your own PC'], ['hardware', 'Your graphics card and memory'], ['use', 'What you can do with it'], ['share', 'More people and more PCs'], ['compare', 'Comparing and deciding']];
const answers = TOPICS.flatMap(([g]) => pages.filter(p => p.url.startsWith('/answers/') && p.group === g).sort((a, b) => a.order - b.order));

// The changelog is Atlas's own, copied to src/CHANGELOG.md by src/refresh.mjs.
// A heading without the labels behind it, such as "Tested with stand-ins".
const bare = s => s.replace(/<span class="(?:state|since)[\s\S]*?<\/span>/g, '');
const slug = s => plain(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>').replace(/\[(.+?)\]\((https:.+?)\)/g, '<a href="$2">$1</a>');
// The newest version that can be downloaded stands open. The older ones, and what is not in a download yet, are folded in and keep their addresses.
const changes = () => {
  const all = read('src/CHANGELOG.md').split(/^## /m).slice(1).map(s => {
    const [head, ...rest] = s.split('\n'), [v, date] = [head.replace(/\s*\(.*/, ''), /\((.*)\)/.exec(head)?.[1]];
    const items = rest.join('\n').split(/^- /m).slice(1).map(x => `<li>${inline(x.trim().replace(/\n\s*/g, ' '))}</li>`).join('');
    return { v, id: `v${v.replace(/\W/g, '-')}`, day: date ? `<time datetime="${date}">${longDay(date)}</time>` : '', list: `<ul>${items}</ul>` };
  });
  const next = all.find(x => x.v === 'Next'), waiting = all.filter(x => x !== next && newer(x.v, release.tag)), [newest, ...older] = all.filter(x => x !== next && !waiting.includes(x));
  const fold = (x, more = '') => `<details id="${x.id}"><summary>${x.v}${x.day && `, ${x.day}`}</summary>${more}${x.list}</details>`;
  return [newest && `<h2 id="${newest.id}">${newest.v}</h2><p>${newest.day}</p>${newest.list}`,
    older.length && `<h2 id="older">Older versions</h2><p>Press a version to see what it brought.</p>${older.map(x => fold(x)).join('')}`,
    (next || waiting.length) && `<h2 id="coming">Coming next</h2>${waiting.map(x => fold(x, `<p><span data-unreleased="${x.v}">Not on the releases page yet.</span></p>`)).join('')}${next ? `<details id="next"><summary>Finished, not in a download yet</summary>${next.list}</details>` : ''}`].filter(Boolean).join('\n');
};

// The page with older versions, from src/older.json. Only the files that a version has are listed: the first betas came for fewer systems.
const SYSTEMS = [['Windows', 'exe', 'exearm'], ['Mac', 'macarm', 'macintel'], ['Ubuntu, Debian, Mint', 'deb', 'debarm'], ['Fedora, openSUSE', 'rpm', 'rpmarm'], ['Other Linux', 'appimage', 'appimagearm'], ['Flatpak', 'flatpak', 'flatpakarm'], ['Snap', 'snap', 'snaparm'],
  ['Windows, without installing', 'zip', 'ziparm'], ['Linux, without installing', 'tar', 'tararm'], ['Android phone', 'apk']], KINDS = { macarm: 'Apple chips', macintel: 'Intel', apk: 'Android app' };
const olderVersions = () => JSON.parse(read('src/older.json')).filter(x => newer(release.tag, x.tag)).map((x, i) => {
  const v = x.tag.replace(/^v/, ''), id = `v${v.replace(/\W/g, '-')}`, size = n => (n < 5e7 ? '' : `, <span data-size="${v}">${(n / 1e9).toFixed(1)} GB</span>`);
  const link = k => x.files[k] && `<li><a href="${esc(x.files[k].url)}">${KINDS[k] ?? (k.endsWith('arm') ? 'ARM' : 'Intel and AMD')}</a>${size(x.files[k].size)}</li>`;
  const rows = SYSTEMS.map(([name, ...keys]) => [name, keys.map(link).filter(Boolean).join('')]).filter(r => r[1]).map(([name, links]) => `<tr><th scope="row">${name}</th><td><ul class="plain">${links}</ul></td></tr>`).join('');
  return `<details id="${id}"${i ? '' : ' open'}><summary><bdi data-n>${v}</bdi>, <time datetime="${x.date}">${longDay(x.date)}</time></summary><p><a href="/changelog.html#${id}">What changed</a></p><div class="table"><table class="stack"><tbody>${rows}</tbody></table></div><p>${x.files.sums ? `<a href="${esc(x.files.sums.url)}">All fingerprints in one file</a> · ` : ''}<a href="${esc(x.page)}">This version on GitHub</a></p></details>`;
}).join('\n');

// When was each page last changed? Taken from git. The oldest commit of a shortened copy names every file, so it does not count.
const changed = new Map();
try {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }), top = git('rev-parse', '--show-prefix').trim();
  let edge = ''; try { edge = fs.readFileSync(path.resolve(root, git('rev-parse', '--git-dir').trim(), 'shallow'), 'utf8'); } catch {}
  let day = ''; for (const l of git('log', '--format=@%H %cs', '--name-only', '--', 'content').split('\n')) { if (l.startsWith('@')) day = edge.includes(l.slice(1, 41)) ? '' : l.slice(42); else if (l && day) { const f = l.slice(top.length + 'content/'.length); if (!changed.has(f)) changed.set(f, day); } }
} catch {}
const dayOf = p => ['/download.html', '/changelog.html', '/older-versions.html'].includes(p.url) ? [changed.get(p.file), release.date].filter(Boolean).sort().at(-1) : changed.get(p.file);
const longDay = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

const rated = rating({ day: longDay, problem: x => problems.push(x) });
function fill(p) {
  let first = true, s = p.body
    .replace(/\{\{state:(\w+)\}\}/g, (_, k) => { const x = STATE[k]; if (!x) { problems.push(`${p.url}: unknown state ${k}`); return ''; } return `<span class="state ${x[0]}" title="${x[2]}">${x[1]}</span>`; })
    .replace(/\{\{since:([\w.-]+)\}\}/g, (_, v) => `<span class="since" data-since="${v}"${newer(v, release.tag) ? '' : ' hidden'}>Comes with <bdi data-n>${v.replace('0.1.0-beta.', 'beta ')}</bdi></span>`)
    .replace(/\{\{shot:([\w-]+)(!?)\|([^|}]+)(?:\|([^}]+))?\}\}/g, (_, n, big, alt, cap) => {
      for (const t of ['night', 'day']) if (!fs.existsSync(at(`assets/shots/${n}-${t}.webp`))) problems.push(`${p.url}: no picture ${n}-${t}.webp`);
      const size = SIZES[n] ?? [1360, 850];
      // The files are a quarter larger than the size they were made for. A very sharp phone gets two dots for each point and not three:
      // nobody sees the difference, and the file has a third of the weight.
      const set = t => fs.existsSync(at(`assets/shots/${n}-${t}-720.webp`)) ? `/assets/shots/${n}-${t}-720.webp 720w, /assets/shots/${n}-${t}.webp ${Math.round(size[0] * 1.25)}w` : `/assets/shots/${n}-${t}.webp`, sizes = `sizes="(max-width: 56em) and (min-resolution: 2.5dppx) 54vw, (max-width: 56em) 94vw, ${big ? '1160px' : p.layout === 'wide' ? '(max-width: 96em) 720px, 850px' : '720px'}"`;
      const load = first ? 'fetchpriority="high"' : 'loading="lazy"'; first = false;
      return `<figure class="shot"><a href="/assets/shots/${n}-night.webp"><picture><source srcset="${set('day')}" ${sizes} media="(prefers-color-scheme: light)" data-day><img src="/assets/shots/${n}-night.webp" srcset="${set('night')}" ${sizes} alt="${esc(alt)}" width="${size[0]}" height="${size[1]}" ${load} decoding="async"></picture></a>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`;
    })
    .replace(/\{\{release\.(\w+)\}\}/g, (_, k) => esc(k === 'tag' ? release.tag.replace(/^v/, '') : k === 'date' ? longDay(release.date) : release[k]))
    .replace('{{changelog}}', changes).replace('{{older}}', olderVersions)
    .replace(/\{\{rating\.answer:(\w+)\}\}/g, (_, k) => rated.answer(k)).replace(/\{\{rating\.(\w+)\}\}/g, (m, k) => rated[k] ?? m)
    .replace('{{badges}}', () => badgeRow({ day: longDay, problem: x => problems.push(x) }))
    .replace(/\{\{models\.(\w+)\}\}/g, (_, part) => models(part))
    .replace('{{answers}}', () => TOPICS.filter(([g]) => answers.some(x => x.group === g)).map(([g, name]) => `<section><h2 id="${g}">${name}</h2><ul class="guide-list">${answers.filter(x => x.group === g).map(x => `<li><a href="${x.url}">${esc(x.nav ?? x.title)}</a><p>${esc(x.lead ?? x.description)}</p></li>`).join('')}</ul></section>`).join(''))
    .replace('{{guides}}', () => GROUPS.map(([g, name]) => `<section><h2 id="${g}">${name}</h2><ul class="guide-list">${guides.filter(x => x.group === g).map(x => `<li><a href="${x.url}">${esc(x.nav ?? x.title)}</a><p>${esc(x.lead ?? x.description)}</p></li>`).join('')}</ul></section>`).join(''))
    .replace(/<pre>/g, '<pre tabindex="0">')
    // On a phone each cell of a table stands on a line of its own, with the name of its column.
    .replace(/<table class="stack">[\s\S]*?<\/table>/g, t => { const heads = [...(/<thead>[\s\S]*?<\/thead>/.exec(t)?.[0] ?? '').matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => plain(m[1])); return heads.length < 3 ? t : t.replace(/<tbody>[\s\S]*<\/tbody>/, b => b.replace(/<tr[^>]*>[\s\S]*?<\/tr>/g, r => { let i = -1; return r.replace(/<(th|td)([ >])/g, (m, c, e) => (++i && heads[i] && !r.includes('data-l=') ? `<${c} data-l="${esc(heads[i])}"${e}` : m)); })); });
  // Every answer has an address of its own.
  const used = new Set([...s.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  s = s.replace(/<details(?![^>]*\sid=)([^>]*)>(\s*<summary>)([\s\S]*?)<\/summary>/g, (m, a, b, q) => { const base = slug(bare(q)).slice(0, 60).replace(/-$/, ''); let id = base, n = 2; while (used.has(id)) id = `${base}-${n++}`; used.add(id); return `<details id="${id}"${a}>${b}${q}</summary>`; });
  if (/\{\{/.test(s)) problems.push(`${p.url}: a {{…}} was not understood: ${/\{\{.{0,40}/.exec(s)[0]}`);
  return s;
}
const SIZES = fs.existsSync(at('src/sizes.json')) ? JSON.parse(read('src/sizes.json')) : {};

// In these languages site.css sets the headings, or all of the text, in the fonts of the device, so our files are not loaded early there.
const DEVICE = ['cs', 'hu', 'pl', 'ru', 'tr', 'uk', 'vi'], NO_FONT = { Michroma: new Set([...DEVICE, 'ar', 'he', 'ja', 'ko', 'th', 'zh']), Inter: new Set(DEVICE) };
const NAV = [['/features.html', 'Features'], ['/guides/index.html', 'Guides'], ['/safety.html', 'Safety'], ['/tested.html', 'What is tested'], ['/faq.html', 'Questions']];
const logo = `<a class="logo" href="/index.html" aria-label="Atlas AI Command, front page"><picture><source srcset="/assets/brand/logo-full-day.svg" media="(prefers-color-scheme: light)" data-day><img src="/assets/brand/logo-full.svg" alt="Atlas AI Command" width="160" height="38"></picture></a>`;

const GITHUB = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.93-.89-1.18-.89-1.18-.73-.5.05-.49.05-.49.8.06 1.23.83 1.23.83.72 1.23 1.88.87 2.34.67.07-.52.28-.88.5-1.08-1.77-.2-3.64-.89-3.64-3.96 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.08-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 8 0Z"/></svg>';
const FOOT = [
  ['Atlas', [['/download.html', 'Download'], ['/features.html', 'Features'], ['/right-for-me.html', 'Is it right for me?'], ['/changelog.html', 'What changed'], ['/older-versions.html', 'Older versions'], ['/papers.html', 'How it works']]],
  ['Help', [['/guides/index.html', 'All guides'], ['/guides/first-steps.html', 'First steps'], ['/guides/fix-problems.html', 'Fix problems'], ['/answers/index.html', 'Answers'], ['/guides/words.html', 'Words explained'], ['/faq.html', 'Questions']]],
  ['Trust', [['/about.html', 'Who makes Atlas'], ['/credits.html', 'Open source credits'], ['/safety.html', 'Safety'], ['/privacy.html', 'Privacy'], ['/privacy-rating.html', 'Privacy rating'], ['/tested.html', 'What is tested'], [REPO + '/blob/main/LICENSE', 'License and terms (MIT)']]],
  ['Project', [[REPO, 'Source code on GitHub'], [REPO + '/issues', 'Report a problem'], [REPO + '/security', 'Report a security problem'], ['/feed.xml', 'Feed of new versions']]],
];
// What is on the sharing pictures.
const CARDS = { home: 'Atlas AI Command, with a picture of its Dashboard', download: 'Download Atlas for Windows, Mac and Linux', guides: 'Guides for Atlas AI Command', safety: 'Safety and privacy in Atlas', tested: 'What has been tested in Atlas, and what has not', features: 'What Atlas AI Command can do', other: 'Atlas AI Command' };
// What decides how the page looks is set before it is drawn, so that nothing moves later: the colors that somebody chose, the system
// (for the hints on the download page), and on a narrow screen the closed list of guides. The policy lets only this script and our own files run.
const EARLY = "{const r=document.documentElement,n=navigator,u=n.userAgent,m=/Macintosh/.test(u);r.classList.add('js');r.dataset.sys=n.userAgentData?.mobile||/Android|iPhone|iPad|iPod/.test(u)||m&&n.maxTouchPoints>1?'phone':m?'mac':/Windows/.test(u)?'win':/Linux/.test(u)?'linux':'';if(matchMedia('(max-width:56.25em)').matches){const o=new MutationObserver(()=>{const s=document.querySelector('.side');if(s){s.open=false;o.disconnect()}});o.observe(r,{childList:true,subtree:true});addEventListener('DOMContentLoaded',()=>o.disconnect())}try{const t=localStorage.getItem('atlas-site-theme');if(t==='light'||t==='dark')r.dataset.theme=t}catch{}}";
const CSP = `default-src 'none'; script-src 'self' 'sha256-${crypto.createHash('sha256').update(EARLY).digest('base64')}'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://api.github.com; manifest-src 'self'; base-uri 'none'; form-action 'self'`;
// A mark that changes with the file, so that a browser never uses an old style for a new page.
const mark = f => crypto.createHash('sha256').update(fs.readFileSync(at(f))).digest('hex').slice(0, 8);

// "On this page". On a wide screen it stands beside the text.
const contents = body => [...body.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g)].map(m => `<li><a href="#${m[1]}">${bare(m[2]).replace(/<[^>]+>/g, '').trim()}</a></li>`);
const onPage = (items, more = '') => `<nav class="toc${more}" aria-label="On this page"><div><strong>On this page</strong><ul>${items.join('')}</ul></div></nav>`;

function guideShell(p, body) {
  const i = guides.indexOf(p), prev = guides[i - 1], next = guides[i + 1];
  const list = GROUPS.map(([g, name]) => `<p id="side-${g}">${name}</p><ul aria-labelledby="side-${g}">${guides.filter(x => x.group === g).map(x => `<li><a href="${x.url}"${x === p ? ' aria-current="page"' : ''}>${esc(x.nav ?? x.title)}</a></li>`).join('')}</ul>`).join('');
  const toc = contents(body);
  return `<div class="wrap docs"><details class="side" open><summary>All guides</summary><nav aria-label="Guides">${list}</nav></details>
<article class="prose"><nav class="crumbs" aria-label="Where you are"><ol><li><a href="/guides/index.html">Guides</a></li><li><a href="/guides/index.html#${p.group}">${GROUPS.find(([g]) => g === p.group)[1]}</a></li><li aria-current="page">${esc(p.nav ?? p.title)}</li></ol></nav><h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead ?? p.description)}</p>${toc.length ? onPage(toc) : ''}
${body}
<p class="page-end">${dayOf(p) ? `Last changed <time datetime="${dayOf(p)}">${longDay(dayOf(p))}</time>. ` : ''}<a href="${REPO}/issues/new?template=website.yml&amp;title=${encodeURIComponent('Website: ' + p.title)}&amp;page=${encodeURIComponent(full(p.url))}">Something wrong on this page? Tell us on GitHub</a></p>
<nav class="pager" aria-label="Next and previous guide">${prev ? `<a href="${prev.url}"><div>Before this</div>${esc(prev.nav ?? prev.title)}</a>` : '<i></i>'}${next ? `<a href="${next.url}"><div>Next</div>${esc(next.nav ?? next.title)}</a>` : ''}</nav></article></div>`;
}

// ---- Other languages. See src/i18n.mjs. The changelog changes every day and the page for a lost address stands for every folder, so both stay English.
const ENGLISH = new Set(['/changelog.html', '/404.html']), english = {}, lack = {}; let listing = true;
const tongues = LANGS.map(l => ({ ...l, words: l.code === 'en' ? null : load(l.code), up: l.code === 'en' ? '' : '/' + l.code }));
for (const l of tongues) l.t = l.code === 'en' ? s => { if (listing && s) { english[number(s)] = s; pieces?.add(s); } return null; } : s => { const t = l.words?.[number(s)]; if (t && !wrong(s, t)) return t; if (s) (lack[l.code] ??= new Set()).add(s); return null; };
// A page is offered in a language once most of its pieces are translated.
const known = new Map();
const inLang = (p, l) => { if (!l.up) return true; const k = l.up + p.url; if (!known.has(k)) known.set(k, mostly(p, l)); return known.get(k); };
const mostly = (p, l) => { if (ENGLISH.has(p.url) || !l.words) return false; const all = [...p.pieces]; return all.filter(x => l.words[number(x)]).length >= all.length * .75; };
const byUrl = new Map(pages.map(p => [p.url, p]));
let pieces = null;
const offered = () => tongues.filter(l => l.code === 'en' || l.words);
const linksIn = (h, l) => l.up ? h.replace(/<a (?![^>]*\shreflang=)[^>]*>/g, a => a.replace(/(\shref=")(\/[^"#]*\.html)/, (m, x, u) => !out.has(u) || !inLang(byUrl.get(u), l) ? m : x + l.up + u)) : h;
const NOTE = '<span>An AI model translated this page from English. If the two differ, <a href="{en}" hreflang="en">the English page</a> counts.</span>';

// Below the answer: others of the same group, then the first of the other groups.
function answerShell(p, body) {
  const more = [...answers.filter(x => x !== p && x.group === p.group), ...answers.filter(x => x.group !== p.group)].slice(0, 4), toc = contents(body);
  return `<div class="wrap"><article class="prose page"><nav class="crumbs" aria-label="Where you are"><ol><li><a href="/answers/index.html">Answers</a></li><li aria-current="page">${esc(p.nav ?? p.title)}</li></ol></nav><h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead ?? p.description)}</p>${toc.length > 2 ? onPage(toc) : ''}
${body}
<div class="callout"><p>Atlas AI Command is free and open source. The newest version is a beta for Windows, Mac and Linux.</p><p class="actions"><a class="btn primary" href="/download.html">Download the beta</a><a class="btn" href="/tested.html">What is tested</a></p></div>
<h2 id="more">More answers</h2><ul class="guide-list">${more.map(x => `<li><a href="${x.url}">${esc(x.nav ?? x.title)}</a><p>${esc(x.lead ?? x.description)}</p></li>`).join('')}</ul>
<p class="page-end">${dayOf(p) ? `Last changed <time datetime="${dayOf(p)}">${longDay(dayOf(p))}</time>. ` : ''}<a href="${REPO}/issues/new?template=website.yml&amp;title=${encodeURIComponent('Website: ' + p.title)}">Something wrong on this page? Tell us on GitHub</a></p></article></div>`;
}

function render(p, l = tongues[0]) {
  const t = s => l.t(s) ?? s;
  let body = fill(p);
  if (guides.includes(p)) body = guideShell(p, body); else if (answers.includes(p)) body = answerShell(p, body);
  else if (p.layout !== 'wide') {
    // A short page, or one with links to its groups, has "On this page" only where there is room beside the text.
    const toc = contents(body), only = toc.length < 6 || body.includes('class="jump"') ? ' wide-only' : '';
    body = `<div class="wrap"><article class="prose page"><h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead ?? p.description)}</p>${toc.length > 2 ? onPage(toc, only) : ''}${body}</article></div>`;
  }
  const lost = p.url === '/404.html', hidden = lost || p.noindex, guide = guides.includes(p) || answers.includes(p), own = l.up + p.url, canon = SITE + own.replace(/index\.html$/, '');
  if (!l.up) { pieces = new Set(); p.pieces = pieces; } body = pageIn(body, l.t, l.tag, labelIn(l)); pieces = null; if (l.up) body = linksIn(body, l);
  const about = t(p.description), langs = !ENGLISH.has(p.url) ? offered().filter(x => inLang(p, x)).map(x => ({ code: x.tag, name: x.name, dir: x.dir, href: x.up + p.url })) : [];
  const name = t(p.head ?? p.title), title = name.includes('Atlas AI Command') || `${name} | Atlas AI Command`.length > 60 ? name : `${name} | Atlas AI Command`; if (!l.up) p.title_ = title;
  const card = p.og ?? (guide || p.url === '/guides/index.html' ? 'guides' : null), picture = card ? `/assets/og/${card}.png` : '/assets/og.png';
  if (!fs.existsSync(at('.' + picture))) problems.push(`${p.url}: no picture ${picture}`);
  const here = u => p.url === u || (u === '/guides/index.html' && p.url.startsWith('/guides/')) ? ' aria-current="page"' : '';
  const html = `<!DOCTYPE html>
<html lang="${l.tag}"${l.dir === 'rtl' ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${esc(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${esc(about)}">
<meta name="robots" content="${hidden ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1'}">
<meta name="referrer" content="strict-origin-when-cross-origin"><meta name="color-scheme" content="light dark">
${lost ? '' : `<link rel="canonical" href="${canon}">
`}${hidden || langs.length < 2 ? '' : langs.map(x => `<link rel="alternate" hreflang="${x.code}" href="${SITE}${x.href.replace(/index\.html$/, '')}">`).join('') + `<link rel="alternate" hreflang="x-default" href="${full(p.url)}">
`}<meta property="og:type" content="${guide ? 'article' : 'website'}"><meta property="og:locale" content="${l.og}"><meta property="og:site_name" content="Atlas AI Command"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">${lost ? '' : `<meta property="og:url" content="${canon}">`}<meta property="og:image" content="${SITE}${picture}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(t(CARDS[card] ?? CARDS.other))}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#060a15" media="(prefers-color-scheme: dark)"><meta name="theme-color" content="#ebe4d4" media="(prefers-color-scheme: light)">
<script>${EARLY}</script>
<link rel="icon" href="/assets/brand/favicon.ico" sizes="32x32"><link rel="icon" href="/assets/brand/app-icon-small.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/brand/apple-touch-icon.png">
${['Michroma', 'Inter'].filter(f => !NO_FONT[f].has(l.code)).map(f => `<link rel="preload" href="/assets/fonts/${f}-latin.woff2" as="font" type="font/woff2" crossorigin>`).join('')}
<link rel="stylesheet" href="/assets/site.css?v=${mark('dist/assets/site.css')}">
<script src="/assets/site.js?v=${mark('dist/assets/site.js')}" defer></script>
${hidden || l.up ? '' : `<link rel="alternate" type="text/markdown" title="This page as plain text" href="${p.url.replace(/\.html$/, '.md')}">
`}<link rel="alternate" type="application/atom+xml" title="New versions of Atlas AI Command" href="/feed.xml">
${hidden ? '' : `<script type="application/ld+json">${schema({ page: { ...p, title: t(p.title), description: about, ...(p.nav ? { nav: t(p.nav) } : {}) }, t, lang: l.up ? l.tag : 'en-US', up: l.up, SITE, REPO, canon, release, group: t(GROUPS.find(([g]) => g === p.group)?.[1] ?? ''), changed: dayOf(p), guide, html: body, picture: SITE + picture, title })}</script>
`}</head>
<body data-release="${esc(release.tag)}" data-up="${lost ? '/' : '../'.repeat(own.split('/').length - 2)}"${l.up ? ` data-search="${l.up}/search.json"` : ''}>
${l.up ? `<script type="application/json" id="t">${JSON.stringify(Object.fromEntries(JS_STRINGS.map(s => [s, t(s)]))).replace(/</g, '\\u003c')}</script>` : (JS_STRINGS.forEach(t), '')}
<a class="skip" href="#main">Skip to the text</a>
${header({ nav: NAV, logo, here, langs })}${sharePanel({ title: name, url: hidden ? SITE + l.up + '/' : canon, description: about })}${langs.length > 1 ? langPanel({ langs, current: l.tag, translated: l.up ? NOTE.replace('{en}', p.url) : 'The other languages were translated by an AI model.' }) : ''}
<main id="main">\0</main>
${lost ? '' : shareEnd()}
<footer><div class="wrap"><div class="foot-brand">${logo.replace('<img ', '<img loading="lazy" ')}<p>Free and open source under the MIT license. In beta.</p><a class="gh" href="${REPO}">${GITHUB}Atlas on GitHub</a>${rated.small}</div>
<nav aria-label="More pages">${FOOT.map(([h, l]) => `<div><h2>${h}</h2><ul>${l.map(([u, n]) => `<li><a href="${u}"${here(u)}>${n}</a></li>`).join('')}</ul></div>`).join('')}</nav>
<p class="small">© 2026 NightCurrent Labs LLC. Atlas AI Command is an independent project and is not affiliated with the projects or companies named on this site. The pictures show made-up people, PCs and projects. This site has no cookies and no trackers, and its <a href="/privacy.html">privacy page</a> says what GitHub sees.</p>${l.up ? `
<p class="small">${NOTE.replace('{en}', p.url)}</p>` : ''}</div></footer>
</body>
</html>`;
  // Every address is made relative, so that the site works at the top of a domain, in a folder, and in a preview. The 404 page can be shown anywhere, so it keeps full addresses.
  const up = '../'.repeat(own.split('/').length - 2), cut = html.indexOf('<body');
  const all = (html.slice(0, cut) + linksIn(pageIn(html.slice(cut), l.t, l.tag, labelIn(l)), l).replace('\0', () => body)).replace(/<(code|b class="ui")/g, '<$1 translate="no"');
  return lost ? all : all.replace(/(\s(?:href|src))="\/(?!\/)/g, `$1="${up}`).replace(/\ssrcset="([^"]+)"/g, (_, l) => ` srcset="${l.replace(/(^|,\s*)\//g, `$1${up}`)}"`);
}

// A quiet "#" behind each heading that has an address. The sign itself is in the style, so it is in no text. It is added only when a
// page is written: "On this page", the search, the plain text copies, the structured data and the translations never see it.
// Heading and link are both named by the words alone, or a screen reader would say them twice.
// The room of a Copy button, and of the box above the answers of "Fixing problems", is made here too. site.js fills both.
const signs = (h, u) => (u.endsWith('/fix-problems.html') ? h.replace(/<h2 id="(?=[\s\S]*<\/main>)/, '<div class="search filter"></div>\n$&') : h).replace(/<pre\b[\s\S]*?<\/pre>/g, '<div class="code">$&</div>').replace(/<(h[23]) id="([^"]+)"([^>]*)>([\s\S]*?)<\/\1>/g, '<$1 id="$2"$3 aria-labelledby="$2-h"><span id="$2-h">$4</span><a class="sign" href="#$2" aria-labelledby="$2-h"></a></$1>');
const full = u => SITE + u.replace(/index\.html$/, '');
const out = new Map(pages.map(p => [p.url, '']));
for (const p of pages) { listing = !ENGLISH.has(p.url); out.set(p.url, render(p)); if (p.words) tongues[0].t(p.words); }
listing = true;
// These stand only on the pages in other languages.
for (const x of ['An AI model translated this page from English. If the two differ, <1>the English page</1> counts.', ...pages.filter(p => p.url === '/changelog.html').flatMap(p => [p.title, p.description, p.words])]) tongues[0].t(x);
listing = false;
for (const l of offered().slice(1)) for (const p of pages.filter(p => inLang(p, l))) out.set(l.up + p.url, render(p, l));
if (OUT === path.join(root, 'dist')) save('en', english);
for (const [u, h] of out) { fs.mkdirSync(path.dirname(at('dist' + u)), { recursive: true }); fs.writeFileSync(at('dist' + u), signs(h, u)); }
const listed = pages.filter(p => p.url !== '/404.html' && !p.noindex), main = h => /<main[^>]*>([\s\S]*)<\/main>/.exec(h)[1];
const put = (f, s) => { fs.mkdirSync(path.dirname(at('dist/' + f)), { recursive: true }); fs.writeFileSync(at('dist/' + f), s); };
put('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${offered().flatMap(l => listed.filter(p => inLang(p, l)).map(p => ({ ...p, u: l.up + p.url }))).map(p => `<url><loc>${full(p.u)}</loc>${dayOf(p) ? `<lastmod>${dayOf(p)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);
// Everybody may read everything. The names are those of search engines and of the programs behind AI assistants, because some of them look for their own name only.
const READERS = ['Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot', 'YandexBot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-User', 'Claude-SearchBot', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'GoogleOther', 'Applebot-Extended', 'MistralAI-User', 'DuckAssistBot', 'meta-externalagent', 'meta-externalfetcher', 'Amazonbot', 'CCBot', 'cohere-ai', 'YouBot'];
put('robots.txt', `# ${SITE}/robots.txt
# Search engines and AI assistants are welcome to read, quote and learn from every page.
# Made for AI assistants: a list of all pages    ${SITE}/llms.txt
#                         all pages in one file  ${SITE}/llms-full.txt
#                         one page as plain text: its address with .md in place of .html

User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

${READERS.map(x => `User-agent: ${x}\n`).join('')}Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

Sitemap: ${SITE}/sitemap.xml
`);
// Bing, Yandex and others take word of changed pages from a site that shows this key. .github/scripts/indexnow.mjs sends it after a publish.
const KEY = crypto.createHash('sha256').update('indexnow ' + SITE).digest('hex').slice(0, 32); put(`${KEY}.txt`, KEY);

// Every page as plain text, a short list of them for AI assistants, and all of them in one file. See https://llmstxt.org
const asText = new Map(listed.map(p => [p, markdown(main(out.get(p.url)), h => /^https?:/.test(h) ? h : full(new URL(h, SITE + p.url).pathname) + new URL(h, SITE + p.url).hash)]));
for (const [p, t] of asText) put(p.url.slice(1).replace(/\.html$/, '.md'), `${t}\n\nThis page: ${full(p.url)}${dayOf(p) ? ` (last changed ${longDay(dayOf(p))})` : ''}\n`);
const [, untold, untried] = /<h3>Not tried for real yet<\/h3><p>([\s\S]*?)<\/p><ul>([\s\S]*?)<\/ul>/.exec(out.get('/index.html')) ?? []; if (!untried) problems.push('llms.txt: the front page has no list of what is not tried for real yet');
const entry = p => `- [${p.title}](${SITE}${p.url.replace(/\.html$/, '.md')}): ${p.description}`, not = new Set(['/index.html', '/guides/index.html', '/answers/index.html']);
const about = `# Atlas AI Command

> A free, open source program for Windows, Mac and Linux that runs AI models on your own PC. Made by NightCurrent Labs LLC, under the MIT license. It is a beta: the newest version is ${release.tag.replace(/^v/, '')}, from ${longDay(release.date)}.

The version for Macs is new, and nobody has used it on a Mac at home yet. There is an app for Android that connects to Atlas on a computer. It is not on Google Play, and nobody has tried it on a real phone yet. ${plain(untold ?? '')}

${[...(untried ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => `- ${plain(m[1])}`).join('\n')}

## Facts

- What it is: a desktop program with a chat, a picture maker, a coding workspace, checks of finished work, reminders, and sharing with people and other PCs
- Systems: Windows 10 and 11, macOS 13.3 or newer, and 64-bit Linux, on Intel, AMD, Apple and other ARM processors
- Price: free, no account with the maker, no advertising, no statistics sent to the maker
- Graphics card: NVIDIA with 6 GB or more is recommended. Without a card, small text models run slowly
- Disk: about 3 GB for Atlas, plus the models
- Privacy: ${plain(rated.place)} Its grade there is ${plain(rated.grade)}, with ${plain(rated.score)} of 100 points, as of ${plain(rated.day)}. No independent audit has been made. ${RATING}
- License: MIT. Source code: ${REPO}
- Languages of this website: ${tongues.filter(l => !l.up || l.words).map(l => l.name).join(', ')}. The program itself is in English

Every page exists as plain text at the same address with .md in place of .html. All of them in one file: ${SITE}/llms-full.txt
`;
put('llms.txt', `${about}
## About Atlas

${listed.filter(p => !/^\/(guides|answers)\//.test(p.url) && !not.has(p.url)).map(entry).join('\n')}
${GROUPS.map(([g, n]) => `\n## Guides: ${n}\n\n${guides.filter(p => p.group === g).map(entry).join('\n')}\n`).join('')}
## Answers to single questions

${answers.map(entry).join('\n')}

## Source

- [Source code on GitHub](${REPO})
- [Downloads of every version](${REPO}/releases)
`);
put('llms-full.txt', [about, ...listed.filter(p => p.url !== '/guides/index.html' && p.url !== '/answers/index.html').map(p => `Address: ${full(p.url)}\n\n${asText.get(p)}`)].join('\n\n---\n\n') + '\n');

// A feed of the versions that can be downloaded.
const versions = read('src/CHANGELOG.md').split(/^## /m).slice(1).map(s => ({ v: s.split(/[\s(]/)[0], day: /\((\d{4}-\d\d-\d\d)\)/.exec(s)?.[1], items: s.split(/^- /m).slice(1).map(x => `<li>${inline(x.trim().replace(/\n\s*/g, ' '))}</li>`).join('') })).filter(x => x.day && !newer(x.v, release.tag));
put('feed.xml', `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>New versions of Atlas AI Command</title><id>${SITE}/changelog.html</id><link href="${SITE}/changelog.html"/><link rel="self" href="${SITE}/feed.xml"/><updated>${versions[0]?.day ?? release.date}T00:00:00Z</updated><author><name>NightCurrent Labs LLC</name></author>\n${versions.map(x => { const u = `${SITE}/changelog.html#v${x.v.replace(/\W/g, '-')}`; return `<entry><title>Atlas ${x.v}</title><id>${u}</id><link href="${u}"/><updated>${x.day}T00:00:00Z</updated><content type="html">${esc(`<ul>${x.items}</ul>`)}</content></entry>`; }).join('\n')}\n</feed>\n`);

// Where to report a security problem (RFC 9116). The date is a year after the site was built.
put('.well-known/security.txt', `Contact: ${REPO}/security/advisories/new\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)}T00:00:00Z\nPolicy: ${REPO}/blob/main/SECURITY.md\nPreferred-Languages: en\nCanonical: ${SITE}/.well-known/security.txt\n`);

// What the search looks through: pages, their sections, single answers and words.
const short = t => t.length > 130 ? t.slice(0, 130).replace(/\s+\S*$/, '') + ' …' : t;
// The first words are shown. The other words of the text are only searched, each one once.
const part = (t, html) => { const all = plain(html), d = short(all), seen = new Set((t + ' ' + d).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)); return { d, x: [...new Set(all.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u))].filter(w => w.length > 1 && !seen.has(w)).join(' ') || undefined }; };
for (const l of offered()) { const found = [], t = s => l.t(s) ?? s; for (const p of listed) {
  const u = inLang(p, l) ? l.up + p.url : p.url, h = main(out.get(u)).replace(/<nav[\s\S]*?<\/nav>/g, ''), name = t(p.nav ?? p.title);
  found.push({ t: p.url === '/index.html' ? 'Atlas AI Command' : t(p.title), u, p: '', k: p.words ? t(p.words) : '', d: plain(t(p.lead ?? p.description)) });
  if (p.url === '/index.html') continue;
  for (const [, , id, t, rest] of h.matchAll(/<(h2|h3|dt) id="([^"]+)"[^>]*>([\s\S]*?)<\/\1>((?:(?!<(?:h[23]|dt|details)[ >])[\s\S])*)/g)) found.push({ t: plain(bare(t)), u: `${u}#${id}`, p: name, ...part(plain(t), rest) });
  for (const [, id, t, a] of h.matchAll(/<details id="([^"]+)"[^>]*>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)) found.push({ t: plain(bare(t)), u: `${u}#${id}`, p: name, ...part(plain(t), a) });
}
put(`${l.up}/search.json`.slice(1), JSON.stringify(found)); }

// Checks: links, anchors, pictures, headings and words.
const ids = new Map([...out].map(([u, h]) => { const l = [...h.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]); for (const x of new Set(l)) if (l.filter(y => y === x).length > 1) problems.push(`${u}: the id "${x}" is there twice`); return [u, new Set(l)]; }));
for (const [u, h] of out) {
  for (const href of [...h.matchAll(/\s(?:href|src)="([^"]+)"/g)].map(m => m[1]).concat([...h.matchAll(/\ssrcset="([^"]+)"/g)].flatMap(m => m[1].split(',').map(x => x.trim().split(' ')[0])))) {
    if (/^(https?:|mailto:)/.test(href)) continue;
    const t = new URL(href, 'http://x' + u), f = decodeURIComponent(t.pathname);
    if (!fs.existsSync(at('dist' + f)) || f.endsWith('/')) problems.push(`${u}: broken link ${href}`);
    else if (t.hash && ids.has(f) && !ids.get(f).has(t.hash.slice(1))) problems.push(`${u}: no such place ${href}`);
  }
  const main = /<main[\s\S]*<\/main>/.exec(h)[0];
  for (const _ of main.matchAll(/<img (?![^>]*alt=)[^>]*>/g)) problems.push(`${u}: a picture has no alt text`);
  if (/<[^>]+\s(?:style|on[a-z]+)="/.test(h)) problems.push(`${u}: a style="" or on…="" attribute, which the policy blocks: ${/<[^>]+\s(?:style|on[a-z]+)="[^"]*"/.exec(h)[0].slice(-60)}`);
  for (const _ of main.matchAll(/<th(?![^>]*scope=)(?:\s[^>]*)?>/g)) problems.push(`${u}: a table heading has no scope`);
  if ((main.match(/<h1/g) ?? []).length !== 1) problems.push(`${u}: must have exactly one h1`);
  if (tongues.some(l => l.up && u.startsWith(l.up + '/'))) continue;
  if (/—|–/.test(main) && u !== '/changelog.html') problems.push(`${u}: a long dash: ${/.{0,30}[—–].{0,20}/.exec(main)[0]}`);
}
const titles = new Map(), texts = new Map();
for (const p of listed) {
  const t = p.title_, d = p.description;
  if (t.length < 20 || t.length > 62) problems.push(`${p.url}: the title has ${t.length} characters: ${t}`);
  if (d.length < 110 || d.length > 160) problems.push(`${p.url}: the description has ${d.length} characters`);
  if (titles.has(t)) problems.push(`${p.url}: the same title as ${titles.get(t)}`); titles.set(t, p.url);
  if (texts.has(d)) problems.push(`${p.url}: the same description as ${texts.get(d)}`); texts.set(d, p.url);
  if (/^\/(guides|answers)\/(?!index\.html)/.test(p.url) && !guides.includes(p) && !answers.includes(p)) problems.push(`${p.url}: a guide without a group is in no list`);
}
for (const x of problems) console.log('PROBLEM ' + x);
for (const l of offered().slice(1)) { const n = lack[l.code]?.size ?? 0; if (n) if (process.argv.includes('--lack')) console.log([...lack[l.code]]); console.log(`${l.name}: ${n} of ${Object.keys(english).length} pieces are still in English`); }
console.log(`${out.size} pages, ${problems.length} problems`);
if (problems.length && process.argv.includes('--strict')) process.exit(1);
