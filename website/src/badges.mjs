// The row of badges on about.html, in the style of shields.io. The website loads nothing from other places, so the pictures are
// files of its own in assets/badges/. src/refresh.mjs fetches them from shields.io when GitHub builds the website. Until then there are
// only the two that never change, drawn here:   node src/badges.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), LIST = path.join(here, 'badges.json'), DIR = path.join(here, '../assets/badges');
const REPO = 'jeremy-nightcurrentlabs/atlas-ai-command', HUB = `https://github.com/${REPO}`, SHIELDS = 'https://img.shields.io';
const LEFT = '0d1426', RIGHT = 'b08422';
// name is said to people who do not see the picture. fixed: what it says is known without asking anybody.
export const BADGES = [
  // The releases page also has the engines, which are not versions of Atlas. So only v… counts, and there is no badge for all downloads.
  { file: 'release', name: 'Newest release', label: 'newest release', get: `/github/v/release/${REPO}?include_prereleases&sort=semver&filter=v*&color=${RIGHT}`, href: `${HUB}/releases` },
  { file: 'license', name: 'License', label: 'license', get: `/github/license/${REPO}?color=${RIGHT}`, href: `${HUB}/blob/main/LICENSE`, fixed: 'MIT' },
  { file: 'platforms', name: 'Runs on', label: 'runs on', get: `/badge/runs_on-Windows_%7C_macOS_%7C_Linux-${RIGHT}?`, href: `${HUB}/releases`, fixed: 'Windows | macOS | Linux' },
  // The color of these two says whether the last run went well, so it stays theirs.
  { file: 'website', name: 'Website checks', label: 'website', get: `/github/actions/workflow/status/${REPO}/website.yml?branch=main`, href: `${HUB}/actions/workflows/website.yml` },
  { file: 'installers', name: 'Installer checks', label: 'installers', get: `/github/actions/workflow/status/${REPO}/installers.yml?branch=main`, href: `${HUB}/actions/workflows/installers.yml` },
];

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const TAGS = new Set(['svg', 'title', 'lineargradient', 'stop', 'clippath', 'mask', 'filter', 'fegaussianblur', 'rect', 'g', 'path', 'text']);
const ATTRS = new Set('xmlns xmlns:xlink width height viewbox role aria-label aria-hidden id x y x1 y1 x2 y2 rx ry d offset stop-color stop-opacity clip-path mask filter stddeviation stroke stroke-width stroke-linejoin stroke-linecap letter-spacing fill fill-opacity text-anchor font-family font-size font-weight text-rendering transform textlength lengthadjust'.split(' '));
/** Is this a small plain drawing: only shapes and words, no script, no style, no link, nothing from another place? Returns what it says, or null. */
export function badgeText(svg) {
  if (typeof svg !== 'string' || svg.length > 8000 || !/^\s*<svg\s[\s\S]*<\/svg>\s*$/.test(svg)) return null;
  const rest = svg.replace(/<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<>]*")*)\s*\/?>/g, (m, end, tag, attrs) => {
    const ok = TAGS.has(tag.toLowerCase()) && [...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].every(([, k, v]) => ATTRS.has(k.toLowerCase())
      && (/^xmlns/.test(k) ? /^http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)$/.test(v) : k === 'aria-label' || !/url\s*\((?!#\w+\))|:|\\|&/i.test(v)));
    return ok ? '' : '<';
  });
  if (/[<>]/.test(rest)) return null;
  const said = decode(/<title>([^<]+)<\/title>/.exec(svg)?.[1] ?? ''), text = /^[^:]+: (.+)$/.exec(said)?.[1];
  // When shields.io cannot find out something, it draws a badge that says so.
  return !text || text.length > 60 || /not found|invalid|inaccessible|unparseable|no releases|no status|unavailable|unknown|rate limit|timed? ?out|error/i.test(text) ? null : text;
}

// How wide a letter of Verdana is at 11 pixels. The drawing says the width too, so a viewer with another font fits the words in.
const wide = s => [...s].reduce((n, c) => n + (/[il|j.,:' ]/.test(c) ? (c === '|' ? 5 : 3.5) : /[frtI]/.test(c) ? 4.6 : /[mwMW]/.test(c) ? 10 : /[A-Z]/.test(c) ? 7.5 : 6.7), 0);
/** A badge of the same look as those of shields.io, from words that are written in this file. */
export function draw(label, text) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const a = Math.round(wide(label)), b = Math.round(wide(text)), l = a + 10, w = l + b + 10;
  const word = (s, x, n) => `<text x="${x * 10}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${n * 10}" aria-hidden="true">${esc(s)}</text><text x="${x * 10}" y="140" transform="scale(.1)" textLength="${n * 10}">${esc(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${esc(`${label}: ${text}`)}"><title>${esc(`${label}: ${text}`)}</title><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient><clipPath id="r"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath><g clip-path="url(#r)"><rect width="${l}" height="20" fill="#${LEFT}"/><rect x="${l}" width="${w - l}" height="20" fill="#${RIGHT}"/><rect width="${w}" height="20" fill="url(#s)"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">${word(label, l / 2, a)}${word(text, l + b / 2 + 5, b)}</g></svg>\n`;
}

const today = () => new Date().toISOString().slice(0, 10), file = b => path.join(DIR, b.file + '.svg');
const load = () => (fs.existsSync(LIST) ? JSON.parse(fs.readFileSync(LIST, 'utf8')) : { taken: today() });
const save = o => fs.writeFileSync(LIST, JSON.stringify(o) + '\n');

/** Fetches every badge. One that cannot be had, or is not a plain drawing, is taken away, and the page shows words in its place. It never stops the build. */
export async function fetchBadges() {
  fs.mkdirSync(DIR, { recursive: true }); let n = 0;
  await Promise.all(BADGES.map(async b => {
    try {
      const r = await fetch(`${SHIELDS}${b.get}&style=flat&labelColor=${LEFT}&label=${encodeURIComponent(b.label)}`, { signal: AbortSignal.timeout(15000), redirect: 'error' });
      const svg = r.ok && /^image\/svg\+xml/.test(r.headers.get('content-type') ?? '') ? await r.text() : '', text = badgeText(svg);
      if (!text || (b.fixed && text !== b.fixed)) throw new Error(`no usable picture (answer ${r.status})`);
      fs.writeFileSync(file(b), svg); n++;
    } catch (e) { console.log(`Badge ${b.file}: ${e.message}`); if (b.fixed) fs.writeFileSync(file(b), draw(b.label, b.fixed)); else fs.rmSync(file(b), { force: true }); }
  }));
  if (n) save({ taken: today() });
  console.log(`${n} of ${BADGES.length} badges fetched`);
}

/** The row for the page. problem(text) hears of a file that is not a plain drawing. */
export function badgeRow({ day, problem }) {
  const items = BADGES.map(b => {
    const svg = fs.existsSync(file(b)) ? fs.readFileSync(file(b), 'utf8') : null, text = svg && badgeText(svg);
    if (svg && !text) problem(`assets/badges/${b.file}.svg is not a plain drawing`);
    const size = k => +(new RegExp(`^\\s*<svg[^>]*\\s${k}="([\\d.]+)"`).exec(svg)?.[1] ?? 0);
    // The words of a missing picture are its name, the same text as in the alt, so that it needs no translation of its own.
    return `<li><a href="${b.href}">${text ? `<img src="/assets/badges/${b.file}.svg" alt="${b.name}" width="${Math.round(size('width'))}" height="${Math.round(size('height'))}" loading="lazy"> <bdi data-n lang="en" class="sr">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</bdi>` : b.name}</a></li>`;
  });
  const { taken } = load();
  return `<ul class="badges">${items.join('')}</ul><p class="fine">As of <time datetime="${taken}">${day(taken)}</time>. The badges have the look of shields.io, but they are files of this website, so nothing is loaded from there. Each one leads to its page on GitHub.</p>`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  fs.mkdirSync(DIR, { recursive: true });
  for (const b of BADGES) if (b.fixed) fs.writeFileSync(file(b), draw(b.label, b.fixed));
  save({ taken: today() });
}
