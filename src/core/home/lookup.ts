// A question in a chat that needs the web: one search, and the first pages it finds, read for the model that answers.
//
//   - The model says what to look for. It never chooses an address of its own: only pages the search found, or an address the
//     person wrote, are opened. So a page cannot talk it into sending something away in an address.
//   - What the pages say reaches the model as quoted text of strangers.
//   - Which pages were read, and when, is written under the answer by code, and only when they really were read.
import { HomeError } from './search.ts';
import { bestStretch, DATA, fence, pageText, type Hit } from './research.ts';

type Seen = { pages: Map<string, string>; hits: Set<string>; at: number; tries: number; trouble: string; found: boolean };
type Deps = { web: (q: string, signal: AbortSignal) => Promise<Hit[]>; page: (url: string, signal: AbortSignal) => Promise<{ url: string; html: string }>; now: () => number };
const READ = 3, EACH = 3000, MOST_TRIES = 4, MOST_SHOWN = 4;
const line = (s: string, n: number) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const same = (u: string) => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return ''; } };
const URLS = /https?:\/\/[^\s<>"'`)\]}]+/gi;
/** The addresses somebody wrote. */
export const addresses = (text: string) => (text.slice(0, 50_000).match(URLS) ?? []).map(u => same(u.replace(/[.,;:!?*_]+$/, ''))).filter(Boolean);

export class LookUps {
  private d: Deps; private jobs = new Map<string, Seen>();
  constructor(d: Deps) { this.d = d; }
  private seen(job: string): Seen {
    let s = this.jobs.get(job); if (!s) { s = { pages: new Map(), hits: new Set(), at: 0, tries: 0, trouble: '', found: false }; this.jobs.set(job, s); if (this.jobs.size > 200) this.jobs.delete(this.jobs.keys().next().value!); }
    return s;
  }
  /** written: what the person wrote, for the addresses in it. may: throws when this person has had enough for today. */
  async run(job: string, a: { search?: unknown; address?: unknown }, written: string, signal: AbortSignal, may: () => void = () => {}): Promise<string> {
    const s = this.seen(job), q = line(typeof a.search === 'string' ? a.search : '', 200), address = typeof a.address === 'string' && a.address.trim() ? same(a.address.trim()) : '';
    if (!q && !address) throw new HomeError(400, 'Say what to search for.');
    if (s.tries >= MOST_TRIES) throw new HomeError(429, `That was ${MOST_TRIES} times for one answer, which is all. Answer with what you have, and say what stays open.`);
    if (address && !s.hits.has(address) && !addresses(written).includes(address)) throw new HomeError(403, 'Only a page that a search found, or an address the person wrote, can be read. Search for it instead.');
    s.tries++;
    try {
      may();
      const hits: Hit[] = address ? [{ url: address, title: new URL(address).hostname, about: '' }] : await this.d.web(q, signal), got: { hit: Hit; text: string }[] = [], hosts = new Map<string, number>(); let why: unknown = null;
      for (const h of hits) s.hits.add(same(h.url));
      const queue = hits.filter(h => { const host = new URL(h.url).hostname, n = hosts.get(host) ?? 0; hosts.set(host, n + 1); return n < 2; }).slice(0, READ + 2);
      await Promise.all(Array.from({ length: READ }, async () => { for (let h; got.length < READ && !signal.aborted && (h = queue.shift());) { try { const text = pageText((await this.d.page(h.url, signal)).html); if (text.length > (address ? 20 : 200)) got.push({ hit: h, text }); } catch (e) { why = e; } } }));
      if (signal.aborted) throw new HomeError(409, 'Stopped.');
      if (!hits.length) return 'The search found nothing. Say so, or search once more with other words.';
      s.found = true; got.sort((x, y) => hits.indexOf(x.hit) - hits.indexOf(y.hit)).splice(READ);
      if (!got.length) {
        if (address) throw (why as any)?.status ? why : new HomeError(502, 'That page could not be read. Some pages only let people in.');
        return `None of the pages found could be read, so nothing is checked. Say so in your answer. ${DATA} What the search says about them:\n${fence(hits.slice(0, 5).map(h => `${h.title} (${h.url}): ${h.about}`).join('\n'))}`;
      }
      s.at = this.d.now(); for (const g of got) s.pages.set(g.hit.url, line(g.hit.title, 120));
      return `${got.length} ${got.length === 1 ? 'page was' : 'pages were'} read. ${DATA} Use only what helps with the question. If the pages do not answer it, or do not agree, say so.\n${got.map(g => fence(`${line(g.hit.title, 150)} (${g.hit.url})\n${bestStretch(g.text, q || written.slice(-500), EACH)}`)).join('\n')}`;
    } catch (e) { if ((e as any)?.status && (e as any).status !== 409) s.trouble = (e as Error).message; throw e; }
  }

  /** The answer as it is sent. known: everything the model was given, so that an address it made up is taken out. */
  sign(job: string, answer: string, known: string): string {
    const s = this.jobs.get(job); this.jobs.delete(job);
    const own = noClaims(answer); if (!s || !s.tries) return own;
    const given = new Set(addressesAll(known));
    const text = own.replace(URLS, u => { const end = /[.,;:!?*_]+$/.exec(u)?.[0] ?? '', clean = u.slice(0, u.length - end.length); return given.has(same(clean)) ? u : `(a link that I took out, because I could not find it)${end}`; });
    if (!s.pages.size) return `${text}\n\n${s.found ? 'I searched the web, but could not read any of the pages, so this is not checked.' : s.trouble ? `I could not look this up on the web. ${s.trouble}` : 'I searched the web and found nothing about this, so this is not checked.'}`;
    // The pages the answer names come first.
    const pages = [...s.pages].sort(([a], [b]) => Number(text.includes(b)) - Number(text.includes(a))).slice(0, MOST_SHOWN);
    return `${text}\n\nPages I read for this:\n${pages.map(([u, t]) => `${t}: ${u}`).join('\n')}\nChecked ${new Date(s.at).toLocaleString('en-US', { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  }
}
const addressesAll = (t: string) => (t.match(URLS) ?? []).map(u => same(u.replace(/[.,;:!?*_]+$/, ''))).filter(Boolean);
/** Takes out what a model claims by itself about when something was checked: only code may say that. */
const CLAIM = /(^|[.!?)] +)[*_([]*(?:last |i )?(?:checked|verified):?(?: on| at| as of)? (?:today|just now|now|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6} \d|\d{1,2}[:.]\d\d|\d{4}-\d\d)\b[^\n]{0,60}$/gim;
export const noClaims = (text: string) => text.replace(CLAIM, '$1').trim();
