// Things on the finished pages that must agree with each other. Build first, then:   node --test website/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { JS_STRINGS } from '../src/top.mjs';
import { badgeText, draw } from '../src/badges.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.resolve(process.env.SITE_DIST ?? path.join(root, 'dist'));
const read = f => fs.readFileSync(path.join(dist, f), 'utf8'), SITE = 'https://atlasaicommand.com/';
const release = JSON.parse(fs.readFileSync(path.join(root, 'src/release.json'), 'utf8'));
const files = fs.readdirSync(dist, { recursive: true }).map(f => String(f).replaceAll('\\', '/')).filter(f => f.endsWith('.html')), pages = files.map(f => ({ f, h: read(f) }));
const listed = pages.filter(p => !/name="robots" content="noindex/.test(p.h));
const decode = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = h => decode(h.replace(/<[^>]+>/g, '')).replace(/\s+/g, '');
// de/faq.html is the German copy of faq.html.
const tongue = f => /^([a-z]{2})\//.exec(f)?.[1] ?? '', bare = f => f.replace(/^[a-z]{2}\//, '');
const graph = h => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(h)[1])['@graph'];

test('the address of a page is the same in its canonical link, its sharing data, its structured data and the sitemap', () => {
  const map = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).sort(), own = [];
  for (const { f, h } of listed) {
    const c = /<link rel="canonical" href="([^"]+)">/.exec(h)[1]; own.push(c);
    assert.equal(c, SITE + f.replace(/index\.html$/, ''), f);
    assert.equal(/property="og:url" content="([^"]+)"/.exec(h)[1], c, f);
    const g = graph(h); assert.ok(g.some(n => n['@id'] === c + '#page' && n.url === c), f);
    const path_ = g.find(n => n['@type'] === 'BreadcrumbList'); if (bare(f) !== 'index.html') assert.equal(path_.itemListElement.at(-1).item, c, f);
  }
  assert.deepEqual(map, own.sort());
});

test('structured data claims nothing that is not on the page, and no ratings', () => {
  for (const { f, h } of listed) {
    assert.doesNotMatch(h, /aggregateRating|"Review"|ratingValue/, f);
    const main = text(/<main[\s\S]*<\/main>/.exec(h)[0]);
    for (const q of graph(h).filter(n => n['@type'] === 'FAQPage').flatMap(n => n.mainEntity)) assert.ok(main.includes(q.name.replace(/\s+/g, '')) && main.includes(q.acceptedAnswer.text.replace(/\s+/g, '').slice(0, 25)), `${f}: ${q.name}`);
  }
  assert.deepEqual(listed.filter(p => graph(p.h).some(n => n['@type'] === 'FAQPage')).map(p => p.f).filter(f => bare(f) !== 'faq.html'), [], 'a question is marked on one page only');
  assert.equal(graph(read('index.html')).find(n => n['@type'] === 'SoftwareApplication').softwareVersion, release.tag.slice(1));
});

test('the policy allows the one script in the page and nothing else, and nothing is loaded from another place', () => {
  for (const { f, h } of pages) {
    const inside = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]); assert.equal(inside.length, 1, f);
    assert.ok(/Content-Security-Policy" content="([^"]+)"/.exec(h)[1].includes(crypto.createHash('sha256').update(inside[0]).digest('base64')), f);
    assert.doesNotMatch(h, /<(?:script|img|source|iframe|video|audio)[^>]*(?:src|srcset)="(?:https?:)?\/\//, f);
    for (const m of h.matchAll(/<link rel="(?:stylesheet|preload|icon)[^>]*href="([^"]+)"/g)) assert.doesNotMatch(m[1], /^(https?:)?\/\//, f);
  }
});

test('the fingerprints on the download page are those of the release', () => {
  const h = read('download.html');
  for (const [k, end] of [['exe', '.exe'], ['deb', '.deb'], ['appimage', '.AppImage']]) assert.ok(h.includes(`data-hash="${end}">${release[k].sha256}<`), k);
});

test('the page with older versions lists every version before the newest, and each file comes from its own release on GitHub', () => {
  const h = read('older-versions.html'), all = JSON.parse(fs.readFileSync(path.join(root, 'src/older.json'), 'utf8')).filter(x => x.tag !== release.tag);
  assert.ok(all.length > 0); assert.doesNotMatch(h, new RegExp(`releases/download/${release.tag.replaceAll('.', '\\.')}/`));
  for (const { tag, files: own } of all) {
    const part = h.split(`<details id="v${tag.slice(1).replace(/\W/g, '-')}"`)[1]?.split('</details>')[0]; assert.ok(part, tag);
    const links = [...part.matchAll(/href="(https:[^"]+\/releases\/download\/[^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(links.sort(), Object.values(own).map(x => x.url).sort(), tag); assert.ok(links.every(u => u.includes(`/download/${tag}/`)), tag);
  }
});

test('every page has a link to the source code in its footer', () => {
  for (const { f, h } of pages) assert.match(/<footer>[\s\S]*<\/footer>/.exec(h)[0], /class="gh" href="https:\/\/github\.com\/jeremy-nightcurrentlabs\/atlas-ai-command"/, f);
});

test('a file is not much heavier than today. Raise a limit only when the new weight is worth it', () => {
  const KB = 1000, size = f => fs.statSync(path.join(dist, f)).size, all = fs.readdirSync(dist, { recursive: true }).map(f => String(f).replaceAll('\\', '/')).map(f => f.replace(/\\/g, '/')).filter(f => fs.statSync(path.join(dist, f)).isFile());
  // Letters such as those of Russian and Thai take two or three bytes each, so a translated page may be heavier.
  const LIMITS = [[/^(?!..\/).*\.html$/, 90], [/^..\/.*\.html$/, 155], [/\/site\.css$/, 44], [/\/site\.js$/, 36], [/^search\.json$/, 360], [/^..\/search\.json$/, 1000], [/\.woff2$/, 42], [/^assets\/shots\//, 165], [/^assets\/og/, 185], [/^assets\/brand\//, 35], [/^assets\/badges\//, 8]];
  for (const f of all) { const most = LIMITS.find(([r]) => r.test(f))?.[1]; if (most) assert.ok(size(f) <= most * KB, `${f} has ${Math.round(size(f) / KB)} KB, and the limit is ${most} KB`); }
  for (const [r] of LIMITS.filter(([r]) => !/\.\.\\\//.test(r.source))) assert.ok(all.some(f => r.test(f)), `no file fits ${r}`);
  const fonts = all.filter(f => f.endsWith('-latin.woff2')).reduce((n, f) => n + size(f), 0); assert.ok(fonts <= 62 * KB, `the fonts of an English page have ${fonts} bytes together`);
});

test('the texts that site.js writes are the ones that get translated', () => {
  const js = fs.readFileSync(path.join(root, 'assets/site.js'), 'utf8'), T = vm.runInNewContext(`(${/const T = (\{[\s\S]*?\n  \});/.exec(js)[1]})`);
  assert.deepEqual(Object.values(T).flatMap(x => (typeof x === 'string' ? x : Object.values(x))).sort(), [...JS_STRINGS].sort());
  for (const k of Object.keys(T)) assert.match(js, new RegExp(`T\\.${k}\\b|T\\[`), `T.${k} is used`);
});

test('robots.txt lets search engines and AI assistants in, and names what is made for them', () => {
  const r = read('robots.txt'); assert.doesNotMatch(r, /^Disallow: *\//m); for (const x of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Bingbot']) assert.ok(r.includes(`User-agent: ${x}\n`), x);
  assert.ok(r.includes(`Sitemap: ${SITE}sitemap.xml`)); assert.ok(r.includes(`${SITE}llms.txt`));
});

test('the pages show the grade that src/rating.json has, and first place only while it is true', () => {
  const { score, grade, list } = JSON.parse(fs.readFileSync(path.join(root, 'src/rating.json'), 'utf8')), first = list.every(x => x[2] <= score), h = read('index.html');
  assert.ok(h.includes(`alt="Atlas AI Command privacy rating: ${grade} (${score}/100)"`)); assert.equal(/top score for privacy/i.test(h), first);
  if (first && list.filter(x => x[2] === score).length > 1) assert.match(h, /Joint top score/);
});

test('every class has a style or is used by site.js', () => {
  const known = new Set([...fs.readFileSync(path.join(root, 'assets/site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.([a-z][\w-]*)/gi), ...fs.readFileSync(path.join(root, 'assets/site.js'), 'utf8').matchAll(/['"`][^'"`\n]*?\.([a-z][\w-]*)/gi)].map(m => m[1]));
  const content = path.join(root, 'content'), from = fs.readdirSync(content, { recursive: true }).map(f => String(f).replaceAll('\\', '/')).filter(f => f.endsWith('.html')).map(f => ({ f: 'content/' + f, h: fs.readFileSync(path.join(content, f), 'utf8') }));
  for (const { f, h } of [...from, ...pages]) for (const [, c] of h.matchAll(/<[a-z][^>]*\sclass="([^"]*)"/g)) for (const x of c.split(/\s+/).filter(Boolean)) assert.ok(known.has(x), `${f}: the class "${x}" is neither in site.css nor in site.js`);
});

test('a heading has a link to itself, and the lists and plain texts know nothing of it', () => {
  for (const { f, h } of pages) for (const [, id, inside] of h.matchAll(/<h[23] id="([^"]+)"[^>]*>([\s\S]*?)<\/h[23]>/g)) assert.ok(inside.endsWith(`<a class="sign" href="#${id}" aria-labelledby="${id}-h"></a>`), `${f}#${id}`);
  for (const f of ['search.json', 'llms-full.txt', 'guides/install.md']) assert.doesNotMatch(read(f), /class="sign"|-h"/, f);
});

test('the changelog starts with the newest download, and older versions and unfinished ones are folded in', () => {
  const h = /<main[\s\S]*<\/main>/.exec(read('changelog.html'))[0], id = v => v.replace(/^v/, 'v').replace(/[^\w]/g, '-'), at = s => h.indexOf(s);
  assert.match(h, new RegExp(`<h2 id="${id(release.tag)}"`));
  const folded = [...h.matchAll(/<details id="([^"]+)"([^>]*)>/g)]; for (const [, x, more] of folded) { assert.ok(at(`id="${x}"`) > at(`id="${id(release.tag)}"`), x); assert.doesNotMatch(more, /open/); }
  if (/id="next"/.test(h)) assert.equal(folded.at(-1)[1], 'next');
});

test('only a plain drawing is taken as a badge', () => {
  const good = draw('license', 'MIT'), put = s => good.replace('</svg>', s + '</svg>');
  assert.equal(badgeText(good), 'MIT'); assert.equal(badgeText(draw('runs on', 'Windows | Linux')), 'Windows | Linux');
  for (const bad of ['<script>1</script>', '<style>a{}</style>', '<image href="x.png"/>', '<a href="https://x.example"><text>1</text></a>', '<rect onload="x()"/>', '<rect fill="url(https://x.example/a)"/>', '<g><foreignObject></foreignObject></g>', '<use href="#s"/>', '<!-- x -->', '<rect fill=red />']) assert.equal(badgeText(put(bad)), null, bad);
  assert.equal(badgeText(draw('website', 'repo or workflow not found')), null); assert.equal(badgeText('<!DOCTYPE html>'), null); assert.equal(badgeText(good.padEnd(9000)), null);
});

test('everything that the search and the lists for assistants name is there', () => {
  const byName = new Map(pages.map(p => ['/' + p.f, p.h])), lists = new Map([...new Set(listed.map(p => tongue(p.f)))].map(l => [l, JSON.parse(read(path.join(l, 'search.json')))])), search = [...lists.values()].flat(), known = new Map([...lists].map(([l, s]) => [l, new Set(s.map(x => x.u))]));
  for (const p of listed) if (bare(p.f) !== 'index.html') for (const [, id] of /<main[\s\S]*<\/main>/.exec(p.h)[0].matchAll(/<(?:h2|h3|dt|details) id="([^"]+)"/g)) assert.ok(known.get(tongue(p.f)).has(`/${p.f}#${id}`), `the search does not know /${p.f}#${id}`);
  for (const { u } of search) { const [p, id] = u.split('#'); assert.ok(byName.has(p), u); if (id) assert.ok(byName.get(p).includes(`id="${id}"`), u); }
  for (const [, u] of read('llms.txt').matchAll(/\]\((https:\/\/atlasaicommand\.com\/[^)]+)\)/g)) assert.ok(fs.existsSync(path.join(dist, u.slice(SITE.length))), u);
  assert.match(read('llms.txt'), /never run on a real AMD or Intel/);
  for (const v of read('feed.xml').matchAll(/<entry><title>Atlas ([^<]+)/g)) assert.ok(read('changelog.html').includes(`id="v${v[1].replace(/\W/g, '-')}"`), v[1]);
  assert.match(read('.well-known/security.txt'), /^Contact: https:/);
});
