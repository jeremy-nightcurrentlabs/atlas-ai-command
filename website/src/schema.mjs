// The description of each page for search engines and assistants (schema.org, as JSON-LD).
// Everything here is also on the page. There are no ratings and no reviews, because Atlas has none.
import { plain } from './text.mjs';

export function schema({ page, SITE, REPO, canon, release, group, changed, guide, html, picture, title, t = s => s, lang = 'en-US', up = '' }) {
  const ORG = SITE + '/#organization', WEB = SITE + '/#website', APP = SITE + '/#software', id = x => ({ '@id': x }), at = u => SITE + up + u.replace(/index\.html$/, '');
  const front = page.url === '/index.html';
  const org = { '@type': 'Organization', '@id': ORG, name: 'NightCurrent Labs LLC', url: SITE + '/', description: t('The maker of Atlas AI Command.'), logo: { '@type': 'ImageObject', url: SITE + '/assets/brand/app-icon-512.png', width: 512, height: 512 }, sameAs: [REPO.replace(/\/[^/]+$/, '')],
    contactPoint: [{ '@type': 'ContactPoint', contactType: 'technical support', url: REPO + '/issues', availableLanguage: 'en' }, { '@type': 'ContactPoint', contactType: 'security', url: REPO + '/security', availableLanguage: 'en' }] };
  const web = { '@type': 'WebSite', '@id': WEB, name: 'Atlas AI Command', alternateName: 'Atlas', url: SITE + '/', inLanguage: 'en-US', publisher: id(ORG) };
  const app = { '@type': 'SoftwareApplication', '@id': APP, name: 'Atlas AI Command', url: SITE + '/', sameAs: [REPO] };
  if (front || page.url === '/download.html' || page.url === '/features.html') Object.assign(app, {
    description: t('A free, open source program for Windows, Mac and Linux that runs AI models on your own PC.'), applicationCategory: 'UtilitiesApplication', operatingSystem: 'Windows 10, Windows 11, macOS 13.3, Linux (64-bit)', processorRequirements: 'x86-64, arm64',
    softwareVersion: release.tag.replace(/^v/, ''), releaseNotes: SITE + '/changelog.html', dateModified: release.date, downloadUrl: SITE + '/download.html', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    license: REPO + '/blob/main/LICENSE', screenshot: ['dashboard', 'workspace', 'mesh'].map(n => `${SITE}/assets/shots/${n}-night.webp`), softwareHelp: { '@type': 'CreativeWork', url: SITE + '/guides/' }, publisher: id(ORG), author: id(ORG) });
  const kind = { '/about.html': 'AboutPage', '/faq.html': 'FAQPage', '/guides/index.html': 'CollectionPage', '/answers/index.html': 'CollectionPage' }[page.url] ?? 'WebPage';
  const node = { '@type': kind, '@id': canon + '#page', url: canon, name: title, description: page.description, inLanguage: lang, isPartOf: id(WEB), about: id(APP), publisher: id(ORG), primaryImageOfPage: { '@type': 'ImageObject', url: picture, width: 1200, height: 630 }, ...(changed ? { dateModified: changed } : {}) };
  const out = [org, web, app, node];
  // The front page repeats a few of these questions. Google wants each one marked on one page only.
  if (kind === 'FAQPage') node.mainEntity = questions(html);
  if (guide) { node.mainEntity = id(canon + '#guide'); out.push({ '@type': 'TechArticle', '@id': canon + '#guide', headline: page.title, description: page.description, image: picture, inLanguage: lang, author: id(ORG), publisher: id(ORG), mainEntityOfPage: id(canon + '#page'), about: id(APP), ...(changed ? { dateModified: changed } : {}) }); }
  const terms = [...html.matchAll(/<dt id="([^"]+)">([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)];
  if (page.url.endsWith('/words.html') && terms.length) out.push({ '@type': 'DefinedTermSet', '@id': canon + '#terms', name: page.title, url: canon, hasDefinedTerm: terms.map(([, i, t, d]) => ({ '@type': 'DefinedTerm', name: plain(t), description: plain(d), url: `${canon}#${i}`, inDefinedTermSet: id(canon + '#terms') })) });
  if (!front) {
    const steps = [['Atlas AI Command', SITE + up + '/'], ...(page.url.startsWith('/answers/') && !page.url.endsWith('/index.html') ? [[t('Answers'), at('/answers/index.html')]] : guide ? [[t('Guides'), at('/guides/index.html')], [group, at('/guides/index.html') + '#' + page.group]] : []), [page.nav ?? page.title, canon]];
    node.breadcrumb = id(canon + '#path'); out.push({ '@type': 'BreadcrumbList', '@id': canon + '#path', itemListElement: steps.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) });
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': out }).replace(/</g, '\\u003c');
}
const questions = html => [...html.matchAll(/<details[^>]*><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(([, q, a]) => ({ q: plain(q), a: plain(a) })).filter(x => x.q.endsWith('?')).map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } }));
