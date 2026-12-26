// Reading a shop's page that a search service named. Nobody chose that address, so it is held tighter than a page the
// owner asks for: https only, and only places on the internet. The address a name leads to is checked in the very moment
// the connection is made, so a name cannot point to the shop first and to this home's network a moment later.
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';
import zlib from 'node:zlib';
import { reachOfAddress } from '../safety.ts';

const MOST = 3_000_000, WAIT = 15_000, HOPS = 4;
/** An error with shy on it: the shop is there, but does not answer a plain program. */
export type PageOpts = { lookup?: (host: string, all: (e: Error | null, list: { address: string; family: number }[]) => void) => void; public?: (ip: string) => boolean; ca?: string;
  /** A file instead of a page, such as a calendar: any kind of text, and never only a part of it. */
  file?: { accept: string; most: number } };

function once(url: URL, signal: AbortSignal, o: PageOpts): Promise<{ to?: string; html?: string }> {
  const ok = o.public ?? (ip => reachOfAddress(ip) === 'internet' && !/^(?:0|22[4-9]|23\d|24\d|25[0-5])\./.test(ip) && !/^(?:ff|64:ff9b|2002:|::)/i.test(ip));
  const find = o.lookup ?? ((host, done) => dns.lookup(host, { all: true }, (e, l) => done(e, l ?? [])));
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return Promise.reject(new Error('Only shops with a name are read.'));
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET', signal, ca: o.ca, agent: false,
      headers: { 'User-Agent': 'atlas-ai-command', Accept: o.file?.accept ?? 'text/html', 'Accept-Language': 'en-US,en;q=0.8', 'Accept-Encoding': 'gzip, br' },
      lookup: (name: string, opt: any, done: any) => find(name, (e, list) => {
        if (e || !list.length) return done(e ?? new Error('That name was not found.'));
        if (!list.every(a => ok(a.address))) return done(new Error('That address is not on the internet, so it was not opened.'));
        if (opt?.all) done(null, list); else done(null, list[0].address, list[0].family);
      }),
    }, res => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location) { res.destroy(); return resolve({ to: res.headers.location }); }
      if (code !== 200 || (!o.file && !/text\/html|xhtml/i.test(res.headers['content-type'] ?? ''))) { res.destroy(); return reject(Object.assign(new Error(`The page answered with code ${code}.`), { shy: [401, 403, 406, 429, 503].includes(code) })); }
      const how = String(res.headers['content-encoding'] ?? '').toLowerCase();
      const body: NodeJS.ReadableStream = how === 'gzip' ? res.pipe(zlib.createGunzip()) : how === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const parts: Buffer[] = []; let size = 0, over = false;
      const end = () => { over = true; res.destroy(); resolve({ html: Buffer.concat(parts).subarray(0, o.file?.most ?? MOST).toString('utf8') }); };
      body.on('data', (c: Buffer) => { parts.push(c); size += c.length; if (o.file && size > o.file.most) { over = true; res.destroy(); reject(new Error('That is too large.')); } else if (!o.file && size >= MOST) end(); });
      body.on('end', end); body.on('error', reject); res.on('error', reject);
      res.on('aborted', () => { if (!over) reject(new Error('The page broke off.')); });
    });
    req.on('error', reject); req.end();
  });
}

/** The page as it was sent, at most 3 MB of it. */
export async function readShop(address: string, outer: AbortSignal, o: PageOpts = {}): Promise<{ url: string; html: string }> {
  const signal = AbortSignal.any([outer, AbortSignal.timeout(WAIT)]);
  let url = address;
  for (let hop = 0; hop <= HOPS; hop++) {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443' && !o.lookup)) throw new Error('Only ordinary https pages are read.');
    const got = await once(u, signal, o);
    if (got.html !== undefined) return { url: u.href, html: got.html };
    url = new URL(got.to!, u).href;
  }
  throw new Error('That page keeps sending the reader on.');
}
