// Things on the finished pages that must agree with each other. Build first, then:   node --test website/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.resolve(process.env.SITE_DIST ?? path.join(root, 'dist'));
const read = f => fs.readFileSync(path.join(dist, f), 'utf8'), SITE = 'https://atlasaicommand.com/';
const release = JSON.parse(fs.readFileSync(path.join(root, 'src/release.json'), 'utf8'));
const files = fs.readdirSync(dist, { recursive: true }).map(String).filter(f => f.endsWith('.html')), pages = files.map(f => ({ f, h: read(f) }));
const listed = pages.filter(p => !/name="robots" content="noindex/.test(p.h));
const decode = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = h => decode(h.replace(/<[^>]+>/g, '')).replace(/\s+/g, '');
const graph = h => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(h)[1])['@graph'];

test('the address of a page is the same in its canonical link, its sharing data, its structured data and the sitemap', () => {
  const map = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).sort(), own = [];
  for (const { f, h } of listed) {
    const c = /<link rel="canonical" href="([^"]+)">/.exec(h)[1]; own.push(c);
    assert.equal(c, SITE + f.replace(/index\.html$/, ''), f);
    assert.equal(/property="og:url" content="([^"]+)"/.exec(h)[1], c, f);
    const g = graph(h); assert.ok(g.some(n => n['@id'] === c + '#page' && n.url === c), f);
    const path_ = g.find(n => n['@type'] === 'BreadcrumbList'); if (f !== 'index.html') assert.equal(path_.itemListElement.at(-1).item, c, f);
  }
  assert.deepEqual(map, own.sort());
});

test('structured data claims nothing that is not on the page, and no ratings', () => {
  for (const { f, h } of listed) {
    assert.doesNotMatch(h, /aggregateRating|"Review"|ratingValue/, f);
    const main = text(/<main[\s\S]*<\/main>/.exec(h)[0]);
    for (const q of graph(h).filter(n => n['@type'] === 'FAQPage').flatMap(n => n.mainEntity)) assert.ok(main.includes(q.name.replace(/\s+/g, '')) && main.includes(q.acceptedAnswer.text.replace(/\s+/g, '').slice(0, 25)), `${f}: ${q.name}`);
  }
  assert.deepEqual(listed.filter(p => graph(p.h).some(n => n['@type'] === 'FAQPage')).map(p => p.f), ['faq.html'], 'a question is marked on one page only');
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

test('every page has a link to the source code in its footer', () => {
  for (const { f, h } of pages) assert.match(/<footer>[\s\S]*<\/footer>/.exec(h)[0], /class="gh" href="https:\/\/github\.com\/jeremy-nightcurrentlabs\/atlas-ai-command"/, f);
});

test('everything that the search and the lists for assistants name is there', () => {
  const byName = new Map(pages.map(p => ['/' + p.f, p.h])), search = JSON.parse(read('search.json')), known = new Set(search.map(x => x.u));
  for (const p of listed) if (p.f !== 'index.html') for (const [, id] of /<main[\s\S]*<\/main>/.exec(p.h)[0].matchAll(/<(?:h2|h3|dt|details) id="([^"]+)"/g)) assert.ok(known.has(`/${p.f}#${id}`), `the search does not know /${p.f}#${id}`);
  for (const { u } of search) { const [p, id] = u.split('#'); assert.ok(byName.has(p), u); if (id) assert.ok(byName.get(p).includes(`id="${id}"`), u); }
  for (const [, u] of read('llms.txt').matchAll(/\]\((https:\/\/atlasaicommand\.com\/[^)]+)\)/g)) assert.ok(fs.existsSync(path.join(dist, u.slice(SITE.length))), u);
  assert.match(read('llms.txt'), /never run on a real AMD or Intel/);
  for (const v of read('feed.xml').matchAll(/<entry><title>Atlas ([^<]+)/g)) assert.ok(read('changelog.html').includes(`id="v${v[1].replace(/\W/g, '-')}"`), v[1]);
  assert.match(read('.well-known/security.txt'), /^Contact: https:/);
});
