// Runs Lighthouse over the built website, as a phone and as a computer, and writes a table for the summary of the run.
//   node .github/scripts/lighthouse.mjs website/dist reports
// Needs Chrome (CHROME_PATH, or where Chrome usually is). Lighthouse is fetched by npx.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

const LIGHTHOUSE = 'lighthouse@13.9.1';
// Below MUST the run fails. Below WISH it warns.
const MUST = { performance: 95, accessibility: 100, 'best-practices': 100, seo: 100 }, WISH = { performance: 100 }, KINDS = Object.keys(MUST);
const dist = path.resolve(process.argv[2]), out = path.resolve(process.argv[3] ?? 'reports');
// One page of each kind, and two in other languages: one with signs of its own and one from right to left.
const answer = fs.readdirSync(path.join(dist, 'answers')).filter(f => f.endsWith('.html') && f !== 'index.html').sort()[0];
const PAGES = ['/index.html', '/download.html', '/features.html', '/faq.html', '/models.html', '/search.html', '/guides/index.html', '/guides/fix-problems.html', '/changelog.html', '/answers/index.html', ...(answer ? [`/answers/${answer}`] : []), '/ja/guides/dashboard.html', '/ar/index.html'];
// After these minutes a page that is good enough, and only not perfect, is not tried again. So the whole run takes about ten minutes.
const PATIENCE = 6, start = Date.now();
fs.mkdirSync(out, { recursive: true });

// Packed like on GitHub Pages, or the speed would look worse than it is.
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, a) => {
  let f; try { f = path.join(dist, decodeURIComponent(new URL(q.url, 'http://x').pathname)); } catch { return a.writeHead(400).end(); }
  if (f.endsWith(path.sep)) f += 'index.html';
  if (!f.startsWith(dist + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return a.writeHead(404).end();
  const end = path.extname(f), pack = /\.(html|css|js|json|svg|xml|txt|webmanifest)$/.test(f) && /gzip/.test(q.headers['accept-encoding'] ?? '');
  const body = fs.readFileSync(f);
  a.writeHead(200, { 'Content-Type': TYPES[end] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600', ...(pack ? { 'Content-Encoding': 'gzip' } : {}) }).end(pack ? zlib.gzipSync(body) : body);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// A page that asks search engines to leave it out, such as the search itself, is not marked down for that.
const hidden = page => /name="robots" content="noindex/.test(fs.readFileSync(path.join(dist, page), 'utf8'));
let n = 0;
async function audit(page, form) {
  const file = path.join(out, `${String(++n).padStart(2, '0')}-${form}${page.replace(/\W+/g, '-')}.json`);
  const args = ['--yes', LIGHTHOUSE, base + page, '--quiet', '--output=json', `--output-path=${file}`, `--only-categories=${KINDS}`, '--chrome-flags=--headless=new --no-sandbox', ...(form === 'desktop' ? ['--preset=desktop'] : []), ...(hidden(page) ? ['--skip-audits=is-crawlable'] : [])];
  // No program of a package runs while it is put in place, and nothing is reported to anybody.
  const code = await new Promise((r, no) => spawn('npx', args, { stdio: 'inherit', timeout: 240_000, env: { ...process.env, npm_config_ignore_scripts: 'true', CI: '1' } }).on('error', no).on('exit', r));
  if (code !== 0 || !fs.existsSync(file)) return null;
  const { categories, audits, runtimeError } = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (runtimeError || KINDS.some(k => typeof categories[k]?.score !== 'number')) return null;
  const wrong = KINDS.flatMap(k => categories[k].auditRefs).filter(r => r.weight > 0 && audits[r.id].score !== null && audits[r.id].score < 1).map(r => audits[r.id].title);
  return { score: Object.fromEntries(KINDS.map(k => [k, Math.round(categories[k].score * 100)])), wrong };
}
const low = (s, want) => Object.keys(want).filter(k => s[k] < want[k]);
const middle = l => l.toSorted((a, b) => a - b)[Math.floor(l.length / 2)];

await audit(PAGES[0], 'mobile');   // the first one also waits for Chrome to start, so it does not count
const rows = [], notes = [];
let bad = 0;
for (const page of PAGES) for (const form of ['mobile', 'desktop']) {
  // A page that is too low is tried twice more, and the middle of the three counts. When the first two agree, the third cannot change it.
  const runs = [await audit(page, form)], first = runs[0]?.score, late = Date.now() - start > PATIENCE * 60_000;
  if (!first || low(first, MUST).length || (!late && low(first, WISH).length)) {
    const second = await audit(page, form); runs.push(second);
    if (!first || !second || KINDS.some(k => first[k] !== second.score[k])) runs.push(await audit(page, form));
  }
  const good = runs.filter(Boolean);
  if (!good.length) { bad++; rows.push(`| ${page} | ${form} | ${KINDS.map(() => '?').join(' | ')} |`); console.log(`::error::${page} (${form}): Lighthouse gave no result`); continue; }
  const score = Object.fromEntries(KINDS.map(k => [k, middle(good.map(g => g.score[k]))])), must = low(score, MUST), wish = low(score, WISH).filter(k => !must.includes(k));
  rows.push(`| ${page} | ${form} | ${KINDS.map(k => (must.includes(k) ? `**${score[k]}** too low` : wish.includes(k) ? `${score[k]} (slow)` : score[k])).join(' | ')} |`);
  for (const w of new Set(good.flatMap(g => g.wrong))) notes.push(`- ${page} (${form}): ${w}`);
  if (must.length) { bad++; console.log(`::error::${page} (${form}): ${must.map(k => `${k} ${score[k]}, needs ${MUST[k]}`).join('; ')}`); }
  if (wish.length) console.log(`::warning::${page} (${form}): performance ${score.performance}, hoped for ${WISH.performance}`);
}
server.close(); server.closeAllConnections();
const text = `## Lighthouse\n\n| Page | As | ${KINDS.join(' | ')} |\n|---|---|${KINDS.map(() => '---').join('|')}|\n${rows.join('\n')}\n\nNeeded: ${Object.entries(MUST).map(([k, v]) => `${k} ${v}`).join(', ')}. Performance from ${MUST.performance} to ${WISH.performance - 1} is only a warning.\n${notes.length ? `\nWhat could be better:\n\n${notes.join('\n')}\n` : ''}`;
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
process.exitCode = bad ? 1 : 0;
