// Tells search engines that take part in IndexNow (Bing, Yandex and others) which pages of the website changed today.
// It sends only addresses of the public website. When they do not answer, nothing is wrong with the publish.
const SITE = 'https://atlasaicommand.com';
try {
  const map = await (await fetch(`${SITE}/sitemap.xml`)).text(), today = new Date().toISOString().slice(0, 10), key = process.argv[2];
  const urlList = [...map.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].filter(m => m[2] === today).map(m => m[1]).slice(0, 5000);
  if (!urlList.length) console.log('No page changed today.');
  else {
    const r = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host: new URL(SITE).host, key, keyLocation: `${SITE}/${key}.txt`, urlList }), signal: AbortSignal.timeout(20_000) });
    console.log(`${urlList.length} pages named, answer ${r.status}`);
  }
} catch (error) { console.log(`Not told: ${error.message}`); }
