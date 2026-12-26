// Ideas for paper trading, from the news of the last week, and how earlier ideas did. Pretend money, and never advice.
//
//   - Nothing here can buy or sell. An idea is only words, a price and a date, and there is no way from here to an order.
//   - A model picks from facts that stand on the pages. Code checks that the short name of the stock is on a page it names, that there
//     is a price for it, and that every number is in the facts. How an idea did is worked out by code alone.
import type { Store } from '../store.ts';
import { HomeError } from './search.ts';
import { DATA, fence, bestStretch, jsonIn, numbers, oneLineOf, readPages, standsOn, type Fact, type Hit } from './research.ts';
import { readSymbol, usd, type Quote } from './paper.ts';

export const INDEX = 'SPY';
const WHAT = `${INDEX}, a fund that follows the 500 large companies of the S&P 500`, MOST = 3, KEEP = 200, NOT = 'Pretend money. This is a game, not advice, and I never buy or sell from an idea.';
type Deps = { store: Store; now: () => number; today: () => string; ask: (a: { system: string; user: string }, userId: string, signal: AbortSignal) => Promise<string>; web: (q: string, signal: AbortSignal) => Promise<Hit[]>; page: (url: string, signal: AbortSignal) => Promise<{ url: string; html: string }>; quotes: (symbols: string[]) => Promise<Map<string, Quote>> };
type Page = { hit: Hit; text: string };
type Row = { id: number; at: number; symbol: string; why: string; against: string; links: string; price: number; market: number };
const percent = (p: number) => `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`, day = (at: number) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** Is the short name of the stock on the page, written as one? One or two letters count only as in "(NYSE: F)" or "$F". */
export const onPage = (symbol: string, text: string) => new RegExp(`${symbol.length > 2 ? '(?:^|[^A-Za-z0-9.])' : '(?:\\$|(?:NYSE|NASDAQ|Nasdaq|AMEX)(?: American)?: ?)'}${symbol.replace('.', '[.-]')}(?![A-Za-z0-9])`).test(text);

export class Ideas {
  private d: Deps;
  constructor(d: Deps) {
    this.d = d;
    d.store.db.exec('CREATE TABLE IF NOT EXISTS home_paper_ideas (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at INTEGER NOT NULL, symbol TEXT NOT NULL, why TEXT NOT NULL, against TEXT NOT NULL, links TEXT NOT NULL, price INTEGER NOT NULL, market INTEGER NOT NULL);');
  }
  removeFor(userId: string) { this.d.store.run('DELETE FROM home_paper_ideas WHERE user_id = ?', userId); }

  /** What the pages of the last week say, as facts whose words really stand there. */
  private async news(userId: string, queries: string[], question: string, signal: AbortSignal): Promise<{ pages: Page[]; facts: Fact[] }> {
    const lists: Hit[][] = []; let trouble: unknown = null;
    for (const q of queries) { try { lists.push(await this.d.web(q, signal)); } catch (e) { trouble = e; } if (signal.aborted) throw new HomeError(409, 'Stopped.'); }
    if (!lists.length) throw trouble;
    const pages = await readPages(lists, this.d.page, signal); if (!pages.length) throw new HomeError(502, 'I could not read any of the pages I found. Try again later.');
    const facts: Fact[] = []; let failed: unknown = null, read = 0;
    for (const [i, p] of pages.entries()) {
      if (signal.aborted) throw new HomeError(409, 'Stopped.');
      let said = ''; try { said = await this.d.ask({ system: `You read one web page with news about companies. Today is ${this.d.today()}. ${DATA} Answer with a JSON list and nothing else: up to 6 entries {"fact": "one plain sentence, with the name of the company", "quote": "the words of the page it stands on, copied letter by letter, 5 to 40 words"}. Only what helps with the question and happened in the last days. Every number in the fact must be in the quote. An empty list if the page does not help.`, user: `Question: ${question}\n\nThe page:\n${fence(bestStretch(p.text, question))}` }, userId, signal); read++; }
      catch (e) { if (signal.aborted) throw e; failed = e; continue; }
      const got = jsonIn(said, '[', ']'); for (const x of Array.isArray(got) ? got.slice(0, 6) : []) { const f = { fact: oneLineOf(x?.fact, 400), quote: oneLineOf(x?.quote, 600), page: i + 1 }; if (f.fact && standsOn(f, p.text)) facts.push(f); }
    }
    if (!read && failed) throw failed;
    return { pages, facts };
  }
  private list(facts: Fact[]) { return fence(facts.map(f => `[${f.page}] ${f.fact} (the page says: "${f.quote}")`).join('\n')); }
  /** A sentence of a model, or '' when it has an address or a number that is in none of the facts. */
  private held(v: unknown, facts: Fact[], more = ''): string { const s = oneLineOf(v, 500).replace(/ ?\[[\d, ]{1,20}\]/g, ''), known = new Set([...facts.flatMap(f => numbers(`${f.fact} ${f.quote}`)), ...numbers(`${more} ${this.d.today()}`)]); return /https?:|www\./i.test(s) || !numbers(s).every(n => known.has(n)) ? '' : s; }

  async why(userId: string, symbol: string, signal: AbortSignal): Promise<string> {
    const q = (await this.d.quotes([symbol])).get(symbol); if (!q) throw new HomeError(404, `I found no price for ${symbol}. Check the short name of the stock.`);
    const price = `${symbol}: ${usd(q.price)}${q.before ? ` (${percent((q.price - q.before) / q.before * 100)} since the close before)` : ''}`;
    const { pages, facts: all } = await this.news(userId, [`${symbol} stock news`, `why is ${symbol} stock moving`], `What happened lately at the company with the stock ${symbol}, and why did its price move?`, signal), facts = all.filter(f => onPage(symbol, pages[f.page - 1].text));
    const links = () => pages.slice(0, 5).map(p => `${oneLineOf(p.hit.title, 120)}: ${p.hit.url}`).join('\n');
    if (!facts.length) return `${price}\n\nI found nothing about ${symbol} from the last week that I could check. These pages may help:\n${links()}\n\n${NOT}`;
    const said = jsonIn(await this.d.ask({ system: `You explain what the news says about one stock. ${DATA} Use only these facts. Answer with JSON and nothing else: {"for": "one or two sentences on what speaks for it or moved it up", "against": "one or two sentences on what speaks against it or moved it down", "open": "one sentence on what the facts do not tell"}. Plain words. No forecast, and never tell anybody to buy or sell.`, user: `The stock: ${symbol}\n\nThe facts:\n${this.list(facts)}` }, userId, signal), '{', '}');
    const up = this.held(said?.for, facts), down = this.held(said?.against, facts), open = this.held(said?.open, facts), used = [...new Set(facts.map(f => f.page))];
    if (!up && !down) throw new HomeError(502, 'The model wrote nothing that I could check against the pages. Try again.');
    const says = [up && `For it: ${up}`, down && `Against it: ${down}`, open && `Not known: ${open}`].filter(Boolean).join('\n');
    return `${price}\n\n${says}\n\nFrom:\n${used.map(p => `${oneLineOf(pages[p - 1].hit.title, 120)}: ${pages[p - 1].hit.url}`).join('\n')}\n\n${NOT}`;
  }

  async ideas(userId: string, signal: AbortSignal, may: () => boolean): Promise<string> {
    // Asked first: without prices an idea could never be looked back at.
    if (!(await this.d.quotes([INDEX])).has(INDEX)) throw new HomeError(502, 'There are no prices right now, so I could not look back at an idea later. Try again in a while.');
    const { pages, facts } = await this.news(userId, ['stock market news this week companies', 'stocks in the news this week earnings NYSE NASDAQ'], 'Which companies on the exchanges in the United States are in the news, with the short name of their stock, and why?', signal);
    if (!facts.length) return `I read ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}, but found no news in them that I could check. Try again tomorrow.`;
    const got = jsonIn(await this.d.ask({ system: `You suggest stocks to look at in a game with pretend money. ${DATA} Use only these facts. Answer with a JSON list and nothing else: up to ${MOST} entries {"symbol": "the short name of the stock, as it stands on the page", "why": "one or two sentences with the reason, from the facts", "against": "one or two sentences with the best reason not to", "pages": [the numbers of the facts it stands on]}. Different companies. Fewer when the facts do not give more, and an empty list when they give none. Plain words, no price targets.`, user: `The facts:\n${this.list(facts)}` }, userId, signal), '[', ']');
    if (signal.aborted) throw new HomeError(409, 'Stopped.');
    const good: { symbol: string; why: string; against: string; links: string[] }[] = [];
    for (const x of Array.isArray(got) ? got.slice(0, 6) : []) {
      let symbol = ''; try { symbol = readSymbol(x?.symbol); } catch { continue; } if (symbol === INDEX || good.some(g => g.symbol === symbol)) continue;
      const nos = [...new Set((Array.isArray(x?.pages) ? x.pages : []).map(Number))].filter((n): n is number => facts.some(f => f.page === n) && onPage(symbol, pages[(n as number) - 1].text)), its = facts.filter(f => nos.includes(f.page)), why = this.held(x?.why, its), against = this.held(x?.against, its);
      if (nos.length && why && against) good.push({ symbol, why, against, links: nos.slice(0, 3).map(n => pages[n - 1].hit.url) });
    }
    const q = good.length ? await this.d.quotes([INDEX, ...good.map(g => g.symbol)]) : new Map<string, Quote>(), market = q.get(INDEX), out = market ? good.filter(g => q.has(g.symbol)).slice(0, MOST) : [];
    if (signal.aborted) throw new HomeError(409, 'Stopped.');
    if (!out.length) return `I read ${pages.length} ${pages.length === 1 ? 'page' : 'pages'} and found no idea that I could check: the stock has to be named on the page, with a reason and a price. Try again tomorrow.`;
    if (may()) for (const g of out) this.d.store.run('INSERT INTO home_paper_ideas (user_id, at, symbol, why, against, links, price, market) VALUES (?,?,?,?,?,?,?,?)', userId, this.d.now(), g.symbol, g.why, g.against, JSON.stringify(g.links), q.get(g.symbol)!.price, market!.price);
    this.d.store.run('DELETE FROM home_paper_ideas WHERE user_id = ? AND id NOT IN (SELECT id FROM home_paper_ideas WHERE user_id = ? ORDER BY id DESC LIMIT ?)', userId, userId, KEEP);
    return ['From the news of the last week:', ...out.map((g, i) => `\n${i + 1}. ${g.symbol}, now ${usd(q.get(g.symbol)!.price)}\nWhy: ${g.why}\nBut: ${g.against}\n${g.links.join('\n')}`), '', `I wrote these down. .paper ideas review tells how they did. ${NOT}`].join('\n');
  }

  /** How the ideas did next to the whole market, from the day each was written down. */
  async review(userId: string): Promise<string> {
    const rows = this.d.store.all<Row>('SELECT * FROM home_paper_ideas WHERE user_id = ? ORDER BY id DESC', userId); if (!rows.length) return 'There are no ideas to look back at yet. Send .paper ideas';
    const q = await this.d.quotes([INDEX, ...new Set(rows.map(r => r.symbol))]), market = q.get(INDEX); if (!market) throw new HomeError(502, `There is no price for ${WHAT}, right now, so I cannot compare. Try again in a while.`);
    const seen = rows.filter(r => q.has(r.symbol)).map(r => ({ ...r, own: (q.get(r.symbol)!.price - r.price) / r.price * 100, all: (market.price - r.market) / r.market * 100 })), gone = rows.length - seen.length, mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
    if (!seen.length) return 'There is no price for any of the earlier ideas right now.';
    const better = seen.filter(r => r.own > r.all).length;
    return [`${seen.length === 1 ? 'One idea' : `${seen.length} ideas`}, each since the day I wrote it down:`, ...seen.slice(0, 10).map(r => `${day(r.at)}, ${r.symbol}: ${percent(r.own)}, the market ${percent(r.all)}`), ...(seen.length > 10 ? [`And ${seen.length - 10} older ones, which are counted here too:`] : []),
      `On average ${percent(mean(seen.map(r => r.own)))}, the market ${percent(mean(seen.map(r => r.all)))}. ${better} of ${seen.length} did better than the market.`, `The market is ${WHAT}. Dividends and splits of shares are not counted.${gone ? ` ${gone} more had no price now.` : ''}`, NOT].join('\n');
  }
}
