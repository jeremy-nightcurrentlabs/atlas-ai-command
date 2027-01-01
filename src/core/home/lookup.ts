// A question in a chat that needs the web: one search, and the first pages it finds, read for the model that answers.
//
//   - The model says what to look for. It never chooses an address of its own: only pages the search found, or an address the
//     person wrote, are opened. So a page cannot talk it into sending something away in an address.
//   - What the pages say reaches the model as quoted text of strangers.
//   - Which pages were read, and when, is written under the answer by code, and only when they really were read.
import { HomeError } from './search.ts';
import { bestStretch, DATA, entities, fence, pageText, type Hit } from './research.ts';

type Seen = { pages: Map<string, string>; hits: Set<string>; at: number; tries: number; trouble: string; found: boolean };
type Deps = { web: (q: string, signal: AbortSignal) => Promise<Hit[]>; page: (url: string, signal: AbortSignal) => Promise<{ url: string; html: string }>; now: () => number };
const READ = 3, EACH = 3000, ONE = 7000, MOST_TRIES = 4, MOST_SHOWN = 4;
const line = (s: string, n: number) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const same = (u: string) => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return ''; } };
const URLS = /https?:\/\/[^\s<>"'`)\]}]+/gi;
/** The addresses somebody wrote. */
export const addresses = (text: string) => (text.slice(0, 50_000).match(URLS) ?? []).map(u => same(u.replace(/[.,;:!?*_]+$/, ''))).filter(Boolean);
/** Endings by which a name without https:// is known to be a website. Those that are more often the ending of a file are left out. */
const SITE = /(?<![\w@./:-])(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+(?:com|org|net|co|io|ai|dev|app|info|biz|me|tv|xyz|online|shop|store|site|blog|cloud|tech|news|edu|gov|eu|us|uk|ca|au|nz|ie|de|at|ch|fr|es|it|pt|nl|be|dk|se|no|fi|pl|cz|jp|kr|in|br|mx|ae|live|page|wiki|gg|fm)(?![\w@-]|\.[a-z\d])(?:\/[^\s<>"'`)\]}]*)?/gi;
/** The websites somebody named, the way people do: "example.com" as well as a whole address. All of them as https. */
export const named = (text: string) => { const t = text.slice(0, 50_000); return [...new Set([...addresses(t).map(u => u.replace(/^http:/, 'https:')), ...(t.match(SITE) ?? []).map(x => same('https://' + x.replace(/[.,;:!?*_]+$/, '')))])].filter(u => u && /[a-z].*\./.test(new URL(u).hostname)); };
const host = (u: string) => new URL(u).hostname.replace(/^www\./, '');
/** Is this one of them? The first page of a named site is, with or without www. */
const isNamed = (u: string, all: string[]) => all.some(x => x === u || (host(x) === host(u) && /^\/?$/.test(new URL(u).pathname) && !new URL(u).search));
const ASKS = /\b(?:go(?:ing)? (?:to|on)|open|visit|look|check|read|see|show|find|found|pull|bring|load|reload|browse|summar\w+|tell|what|who|try|call|access|review|compare|web ?sites?|web ?pages?|sites?|pages?|address|url|link)\b/i, NOT = /\b(?:do not|don['’]?t|never|without|no need to) (?:\w+ )?(?:go|open|visit|look|check|read|load|browse)/i;
const THERE = /\b(?:(?:the|that|this|its|their) (?:web ?)?(?:site|page|address|link)|look it up|open it|go there|try (?:it |that |this )?again)\b/i;
/** The page a spoken request wants opened, which Atlas then opens itself: a small model may say that it looked and never do it. before: what the person said earlier, the newest last. */
export function toOpen(text: string, before: string[] = []): string {
  if (NOT.test(text)) return ''; const here = named(text);
  if (here.length) return ASKS.test(text) || text.trim().split(/\s+/).length <= 4 ? here.at(-1)! : '';
  return THERE.test(text) ? before.slice(-3).reverse().map(t => named(t).at(-1)).find(Boolean) ?? '' : '';
}
/** Why a page was not read, in words for the person. Nothing else may be said about it. */
function whyNot(e: any, url: string): HomeError {
  const at = new URL(url).hostname, gone = /address could not be found/.test(e?.message ?? ''); if (e?.status && !gone) return e; const code = gone ? 'ENOTFOUND' : String(e?.code ?? e?.cause?.code ?? ''), answered = /code (\d{3})/.exec(e?.message ?? '')?.[1];
  const why = code === 'ENOTFOUND' ? `There is no website with the name ${at}. Perhaps it is spelled another way.` : code === 'EAI_AGAIN' ? `The name ${at} could not be looked up. This PC may have no internet right now.`
    : answered === '404' || answered === '410' ? `${at} is there, but it has no such page (code ${answered}).` : ['401', '403', '406', '429', '503'].includes(answered!) ? `${at} is there, but it does not let programs read this page (code ${answered}).` : answered && answered !== '200' ? `${at} answered with an error of its own (code ${answered}).` : answered ? `${at} gave back a file and not a page, so it was not read.`
    : /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/.test(code) ? `The secure connection to ${at} did not work.` : code === 'ECONNREFUSED' || code === 'ECONNRESET' ? `${at} did not take the connection.` : e?.name === 'TimeoutError' || e?.name === 'AbortError' || code === 'ETIMEDOUT' || code === 'ABORT_ERR' ? `${at} did not answer in time.` : /not on the internet|ordinary https|keeps sending/.test(e?.message ?? '') ? e.message : `${at} could not be read.`;
  return new HomeError(502, why);
}
const EMPTY = 'is there, but it shows its words only in a real browser, so there was nothing to read.';
/** The name of a page and what it says about itself. Some pages have no other words until a browser draws them. */
function about(html: string): { title: string; words: string } {
  const head = html.slice(0, 200_000), tag = [...head.matchAll(/<meta\b[^>]{0,2000}>/gi)].map(m => m[0]).find(t => /(?:name|property)\s*=\s*["']?(?:og:)?description\b/i.test(t)) ?? '', c = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  return { title: line(entities(/<title\b[^>]*>([^<]{0,500})/i.exec(head)?.[1] ?? ''), 150), words: line(entities(c?.[1] ?? c?.[2] ?? ''), 600) };
}

export class LookUps {
  private d: Deps; private jobs = new Map<string, Seen>();
  constructor(d: Deps) { this.d = d; }
  private seen(job: string): Seen {
    let s = this.jobs.get(job); if (!s) { s = { pages: new Map(), hits: new Set(), at: 0, tries: 0, trouble: '', found: false }; this.jobs.set(job, s); if (this.jobs.size > 200) this.jobs.delete(this.jobs.keys().next().value!); }
    return s;
  }
  /** written: what the person wrote, for the addresses in it. may: throws when this person has had enough for today. */
  async run(job: string, a: { search?: unknown; address?: unknown }, written: string, signal: AbortSignal, may: () => void = () => {}): Promise<string> {
    const s = this.seen(job), q = line(typeof a.search === 'string' ? a.search : '', 200), address = typeof a.address === 'string' && a.address.trim() ? same(/^https?:/i.test(a.address.trim()) ? a.address.trim() : 'https://' + a.address.trim()) : '';
    if (!q && !address) throw new HomeError(400, 'Say what to search for.');
    if (s.tries >= MOST_TRIES) throw new HomeError(429, `That was ${MOST_TRIES} times for one answer, which is all. Answer with what you have, and say what stays open.`);
    if (address && !s.hits.has(address) && !addresses(written).includes(address) && !isNamed(address, named(written))) throw new HomeError(403, 'Only a page that a search found, or an address the person wrote, can be read. Search for it instead.');
    s.tries++;
    try {
      may();
      const hits: Hit[] = address ? [{ url: address, title: new URL(address).hostname, about: '' }] : await this.d.web(q, signal), got: { hit: Hit; text: string }[] = [], hosts = new Map<string, number>(); let why: unknown = null;
      for (const h of hits) s.hits.add(same(h.url));
      const queue = hits.filter(h => { const host = new URL(h.url).hostname, n = hosts.get(host) ?? 0; hosts.set(host, n + 1); return n < 2; }).slice(0, READ + 2);
      await Promise.all(Array.from({ length: READ }, async () => { for (let h; got.length < READ && !signal.aborted && (h = queue.shift());) { try { const html = (await this.d.page(h.url, signal)).html, text = pageText(html); if (address) { const a = about(html); h.title = a.title || h.title; if (text.length > 20 || a.words) got.push({ hit: h, text: [a.words, text].filter(Boolean).join('\n') }); } else if (text.length > 200) got.push({ hit: h, text }); } catch (e) { why = e; } } }));
      if (signal.aborted) throw new HomeError(409, 'Stopped.');
      if (!hits.length) return 'The search found nothing. Say so, or search once more with other words.';
      s.found = true; got.sort((x, y) => hits.indexOf(x.hit) - hits.indexOf(y.hit)).splice(READ);
      if (!got.length) {
        if (address) throw why ? whyNot(why, address) : new HomeError(502, `${new URL(address).hostname} ${EMPTY}`);
        return `None of the pages found could be read, so nothing is checked. Say so in your answer. ${DATA} What the search says about them:\n${fence(hits.slice(0, 5).map(h => `${h.title} (${h.url}): ${h.about}`).join('\n'))}`;
      }
      s.at = this.d.now(); for (const g of got) s.pages.set(g.hit.url, line(g.hit.title, 120));
      return `${got.length} ${got.length === 1 ? 'page was' : 'pages were'} read. ${DATA} Use only what helps with the question. If the pages do not answer it, or do not agree, say so.\n${got.map(g => fence(`${line(g.hit.title, 150)} (${g.hit.url})\n${bestStretch(g.text, q || written.slice(-500), address ? ONE : EACH)}`)).join('\n')}`;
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
