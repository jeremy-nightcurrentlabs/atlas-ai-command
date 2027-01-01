// Paper trading: buying and selling stocks with pretend money at real prices. No order ever leaves Atlas, and there is no code
// here that could send one: the only thing asked of the outside is the price of a stock.
//
//   - Prices come from Alpaca's free market data, with a key of the owner's own. Only the short names of the stocks are sent.
//   - Money is counted in whole units of $0.0001 and shares in millionths, so nothing is lost to rounding.
//   - Every trade happens at the last price paid at the exchange. When the market is closed, that is the last one of the day.
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from '../store.ts';
import { writeFileAtomic } from '../paths.ts';
import { HomeError } from './search.ts';

const M = 10_000, SH = 1_000_000, HOUR = 3_600_000;
export const START_MONEY = 100_000;
const HOST = 'https://data.alpaca.markets', FRESH = 20_000, UNKNOWN = 2 * 60_000, A_MINUTE = 100, EACH = 40, OLD = 10 * 24 * HOUR, MOST = 100;
export const STOCKS = { id: 'stock', name: 'Alpaca', signUp: 'https://app.alpaca.markets/signup' };
const bad = (m: string) => new HomeError(400, m);

export type Quote = { symbol: string; price: number; at: number; before: number | null };        // price in units of $0.0001
export type Position = { symbol: string; shares: number; cost: number; price: number | null; at: number | null; worth: number; gain: number | null; today: number | null };
export type Account = { cash: number; worth: number; gain: number; gainPercent: number; since: number; complete: boolean; positions: Position[] };
export type Order = { side: 'buy' | 'sell'; symbol: string; shares?: number; money?: number; all?: boolean };

/** A price in units of $0.0001, or 0 when that is not one. */
const units = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e7 ? Math.round(v * M) : 0);
const amount = (price: number, shares: number) => Number((BigInt(price) * BigInt(shares) + BigInt(SH / 2)) / BigInt(SH));
export const usd = (units: number) => (units < 0 ? '-' : '') + '$' + (Math.abs(units) / M).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(units) < M ? 4 : 2 });
export const count = (shares: number) => (shares / SH).toLocaleString('en-US', { maximumFractionDigits: 6 });
const signed = (units: number) => (units >= 0 ? '+' : '') + usd(units), percent = (p: number) => `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`;
const SYMBOL = /^[A-Z]{1,5}(?:\.[A-Z]{1,2})?$/;
export function readSymbol(s: unknown): string {
  const t = String(s ?? '').trim().replace(/^\$/, '').toUpperCase().replace('-', '.');
  if (!SYMBOL.test(t)) throw bad('I need the short name of the stock, for example AAPL for Apple.');
  return t;
}
const number = (s: string) => Number(s.replace(/[$,\sk]/gi, '')) * (/k$/i.test(s) ? 1000 : 1);

/** "buy $500 AAPL", "buy 5 shares of AAPL", "sell all AAPL". What could mean dollars or shares is asked back. */
export function readOrder(side: 'buy' | 'sell', text: string): Order {
  const t = text.slice(0, 200).trim().replace(/[.!]+$/, '').replace(/\s+/g, ' ').replace(/ stocks?$/i, '').replace(/\b(?:worth(?: of)?|of) /gi, '').replace(/ in (?=\$?[a-z])/gi, ' ').replace(/ for (?=\$|\d)/gi, ' ').replace(/^all (?:of )?my /i, 'all ');
  const N = '((?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?k?|\\.\\d+)', NAME = '\\$?(?!(?:shares?|dollars|usd)\\b)([A-Za-z]{1,5}(?:[.-][A-Za-z]{1,2})?)', USD = `(?:\\$ ?${N}|${N} ?(?:\\$|dollars|usd))`;
  const read = (re: string) => new RegExp(`^${re}$`, 'i').exec(t); let m: RegExpExecArray | null;
  if (side === 'sell' && (m = read(`all (?:shares )?${NAME}(?: shares)?`) ?? read(`${NAME} all`))) return { side, symbol: readSymbol(m[1]), all: true };
  if ((m = read(`${USD} ${NAME}`))) return { side, symbol: readSymbol(m[3]), money: number(m[1] ?? m[2]) };
  if ((m = read(`${NAME} ${USD}`))) return { side, symbol: readSymbol(m[1]), money: number(m[2] ?? m[3]) };
  if ((m = read(`${N}(?: shares?)? ${NAME}`) ?? read(`${N} ${NAME} shares?`))) return { side, symbol: readSymbol(m[2]), shares: number(m[1]) };
  if ((m = read(`${NAME} ${N} shares?`))) return { side, symbol: readSymbol(m[1]), shares: number(m[2]) };
  if ((m = read(`${NAME} ${N}`))) throw bad(`Do you mean dollars or shares? Send .paper ${side} $${m[2]} ${m[1].toUpperCase()} or .paper ${side} ${m[2]} shares ${m[1].toUpperCase()}`);
  throw bad(side === 'buy' ? 'Buy like this: .paper buy $500 AAPL, or .paper buy 5 shares AAPL' : 'Sell like this: .paper sell all AAPL, .paper sell 5 shares AAPL, or .paper sell $500 AAPL');
}

type Deps = { store: Store; root: string; name: (userId: string) => string; allowUrl: (url: string) => Promise<unknown>; fetch?: typeof fetch; changed: () => void; now?: () => number; may: (userId: string) => boolean };
type Row = { symbol: string; shares: number; cost: number };

export class Paper {
  private d: Deps; private seen = new Map<string, Quote & { read: number }>(); private calls: number[] = []; private timer: NodeJS.Timeout | null = null; private halt = new AbortController(); private busy: Promise<unknown> | null = null;
  constructor(d: Deps) {
    this.d = d;
    d.store.db.exec(`CREATE TABLE IF NOT EXISTS home_paper (user_id TEXT PRIMARY KEY, cash INTEGER NOT NULL, since INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS home_paper_held (user_id TEXT NOT NULL, symbol TEXT NOT NULL, shares INTEGER NOT NULL, cost INTEGER NOT NULL, PRIMARY KEY (user_id, symbol));
      CREATE TABLE IF NOT EXISTS home_paper_trades (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at INTEGER NOT NULL, side TEXT NOT NULL, symbol TEXT NOT NULL, shares INTEGER NOT NULL, price INTEGER NOT NULL, money INTEGER NOT NULL, gain INTEGER);
      CREATE TABLE IF NOT EXISTS home_paper_watch (user_id TEXT NOT NULL, symbol TEXT NOT NULL, PRIMARY KEY (user_id, symbol));
      CREATE TABLE IF NOT EXISTS home_paper_days (user_id TEXT NOT NULL, day TEXT NOT NULL, worth INTEGER NOT NULL, PRIMARY KEY (user_id, day));`);
  }
  private now() { return (this.d.now ?? Date.now)(); }

  // ---------- the key: two parts, in a file of their own that only this user can read. Never sent to a screen again.

  private file() { return path.join(this.d.root, 'paper-keys.json'); }
  private key(): { id: string; secret: string } | null { try { const k = JSON.parse(fs.readFileSync(this.file(), 'utf8')); return typeof k?.id === 'string' && typeof k?.secret === 'string' ? k : null; } catch { return null; } }
  ready(): boolean { return !!this.key(); }
  setKey(id: unknown, secret: unknown) {
    if (id === null) fs.rmSync(this.file(), { force: true });
    else {
      const ok = (v: unknown): v is string => typeof v === 'string' && /^[\x21-\x7e]{8,300}$/.test(v.trim());
      if (!ok(id) || !ok(secret)) throw bad('That does not look like a key. Alpaca gives two parts, the key and its secret. Copy both once more, without spaces.');
      writeFileAtomic(this.file(), JSON.stringify({ id: id.trim(), secret: secret.trim() }));
    }
    this.seen.clear(); this.pasts.clear();
    this.d.store.logChange('owner', id === null ? 'The key for Alpaca was removed' : 'A key for Alpaca was saved', null, null);
    this.d.changed();
  }

  // ---------- prices

  /** The last price of each. A name Alpaca does not know, or that has not been traded for days, is not in the answer. */
  /** The last time the prices could not be had, and whether it has worked since. */
  last: { at: number; text: string; since: boolean } | null = null;
  async quotes(symbols: string[]): Promise<Map<string, Quote>> {
    const now = this.now(), want = [...new Set(symbols)].filter(s => !(this.seen.has(s) && now - this.seen.get(s)!.read < (this.seen.get(s)!.price ? FRESH : UNKNOWN)));
    try { for (let i = 0; i < want.length; i += MOST) await this.ask(want.slice(i, i + MOST)); if (want.length && this.last) this.last.since = true; }
    catch (e) { if (this.ready()) this.last = { at: now, text: String((e as Error).message).slice(0, 300), since: false }; throw e; }
    const out = new Map<string, Quote>(); for (const s of symbols) { const q = this.seen.get(s); if (q?.price) out.set(s, q); }
    return out;
  }
  private async ask(symbols: string[]) {
    const u = new URL('/v2/stocks/snapshots', HOST); u.searchParams.set('symbols', symbols.join(',')); u.searchParams.set('feed', 'iex');
    const r = await this.fetch(u), now = this.now();
    // One name it does not know can make it refuse the whole list. Then each half is asked for by itself, and so on, until only that name is left.
    if (!r.known && symbols.length > 1) { const half = symbols.length >> 1; await this.ask(symbols.slice(0, half)); await this.ask(symbols.slice(half)); return; }
    for (const s of symbols) {
      const x = r.body?.[s], at = Date.parse(x?.latestTrade?.t ?? ''), price = units(x?.latestTrade?.p), good = price && Number.isFinite(at) && now - at < OLD;
      this.seen.set(s, { symbol: s, price: good ? price : 0, at: good ? at : 0, before: units(x?.prevDailyBar?.c) || null, read: now });
    }
    if (this.seen.size > 2000) for (const k of [...this.seen.keys()].slice(0, 1000)) this.seen.delete(k);
  }
  /** One question to Alpaca. known: false when it does not know a name in it. */
  private async fetch(u: URL): Promise<{ body: any; known: boolean }> {
    const key = this.key(); if (!key) throw new HomeError(409, 'Paper trading needs a free key from Alpaca for the prices. The owner can add it on the Home screen, under Paper trading.');
    await this.d.allowUrl(HOST);
    const now = this.now(); this.calls = this.calls.filter(t => t > now - 60_000);
    if (this.calls.length >= A_MINUTE) throw new HomeError(429, 'That was a lot at once. Try again in a minute.');
    this.calls.push(now);
    let r: Response, text: string;
    try { r = await (this.d.fetch ?? fetch)(u.href, { redirect: 'error', signal: AbortSignal.any([this.halt.signal, AbortSignal.timeout(20_000)]), headers: { Accept: 'application/json', 'User-Agent': 'atlas-ai-command', 'APCA-API-KEY-ID': key.id, 'APCA-API-SECRET-KEY': key.secret } }); text = await r.text(); }
    catch { throw new HomeError(502, 'Alpaca could not be reached. Try again in a while.'); }
    if (r.status === 401 || r.status === 403) throw new HomeError(409, 'Alpaca did not accept the key. The owner can enter it again on the Home screen, under Paper trading.');
    if (r.status === 429) throw new HomeError(429, 'Alpaca says it was asked too often. Try again in a minute.');
    if (!r.ok && r.status !== 400 && r.status !== 404 && r.status !== 422) throw new HomeError(502, `Alpaca had a problem (code ${r.status}). Try again in a while.`);
    if (!r.ok) return { body: {}, known: r.status === 404 };
    try { return { body: JSON.parse(text), known: true }; } catch { throw new HomeError(502, 'Alpaca did not answer in the expected way.'); }
  }
  private pasts = new Map<string, { read: number; days: { day: string; price: number }[] }>();
  /** What one stock cost at the end of each trading day of the last three months, as if later splits had been there already. From the same place, with the same key. */
  async past(symbol: string): Promise<{ day: string; price: number }[]> {
    const now = this.now(), had = this.pasts.get(symbol); if (had && now - had.read < HOUR) return had.days;
    const u = new URL('/v2/stocks/bars', HOST);
    for (const [k, v] of Object.entries({ symbols: symbol, timeframe: '1Day', start: this.day(now - 92 * 24 * HOUR), limit: '200', adjustment: 'split', feed: 'iex' })) u.searchParams.set(k, v);
    const { body } = await this.fetch(u), bars: any[] = Array.isArray(body?.bars?.[symbol]) ? body.bars[symbol].slice(0, 200) : [];
    const days = bars.map(b => ({ at: Date.parse(b?.t ?? ''), price: units(b?.c) })).filter(b => b.price && Number.isFinite(b.at)).map(b => ({ day: this.day(b.at), price: b.price }));
    if (this.pasts.size > 200) this.pasts.clear(); this.pasts.set(symbol, { read: now, days });
    return days;
  }
  private async one(symbol: string): Promise<Quote> { const q = (await this.quotes([symbol])).get(symbol); if (!q) throw new HomeError(404, `I found no price for ${symbol}. Check the short name of the stock.`); return q; }

  // ---------- accounts

  has(userId: string): boolean { return !!this.d.store.get('SELECT 1 FROM home_paper WHERE user_id = ?', userId); }
  private need(userId: string): { cash: number; since: number } { const a = this.d.store.get<{ cash: number; since: number }>('SELECT cash, since FROM home_paper WHERE user_id = ?', userId); if (!a) throw new HomeError(409, 'You have not started yet. Send .paper start for $100,000 of pretend money.'); return a; }
  private all(what: () => void) { this.d.store.db.exec('BEGIN'); try { what(); this.d.store.db.exec('COMMIT'); } catch (e) { this.d.store.db.exec('ROLLBACK'); throw e; } }
  start(userId: string, over = false) {
    if (this.has(userId) && !over) throw new HomeError(409, 'You have started already. To begin again from $100,000, send .paper start over');
    this.all(() => { this.wipe(userId, false); this.d.store.run('INSERT INTO home_paper (user_id, cash, since) VALUES (?,?,?)', userId, START_MONEY * M, this.now()); });
    this.d.changed();
  }
  private wipe(userId: string, watch: boolean) { for (const t of ['home_paper', 'home_paper_held', 'home_paper_trades', 'home_paper_days', ...(watch ? ['home_paper_watch'] : [])]) this.d.store.run(`DELETE FROM ${t} WHERE user_id = ?`, userId); }
  removeFor(userId: string) { this.wipe(userId, true); }
  private held(userId: string): Row[] { return this.d.store.all<Row>('SELECT symbol, shares, cost FROM home_paper_held WHERE user_id = ? ORDER BY symbol', userId); }

  private count(userId: string, q: Map<string, Quote>): Account {
    const a = this.need(userId);
    const positions = this.held(userId).map((h): Position => { const p = q.get(h.symbol), worth = p ? amount(p.price, h.shares) : h.cost; return { ...h, price: p?.price ?? null, at: p?.at ?? null, worth, gain: p ? worth - h.cost : null, today: p?.before ? amount(p.price, h.shares) - amount(p.before, h.shares) : null }; }).sort((x, y) => y.worth - x.worth);
    const worth = a.cash + positions.reduce((n, p) => n + p.worth, 0), gain = worth - START_MONEY * M;
    return { cash: a.cash, worth, gain, gainPercent: gain / (START_MONEY * M) * 100, since: a.since, complete: positions.every(p => p.price !== null), positions };
  }
  private day(at = this.now()) { return new Date(at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  private mark(userId: string, a: Account) { if (a.complete) this.d.store.run('INSERT INTO home_paper_days (user_id, day, worth) VALUES (?,?,?) ON CONFLICT(user_id, day) DO UPDATE SET worth = excluded.worth', userId, this.day(), a.worth); }
  async account(userId: string): Promise<Account> { this.need(userId); const a = this.count(userId, await this.quotes(this.held(userId).map(h => h.symbol))); this.mark(userId, a); return a; }
  /** Everybody, from the most to the least. */
  async board(): Promise<{ userId: string; name: string; worth: number; gainPercent: number }[]> {
    const ids = this.d.store.all<{ user_id: string }>('SELECT user_id FROM home_paper').map(x => x.user_id), q = await this.quotes(ids.flatMap(id => this.held(id).map(h => h.symbol)));
    return ids.map(id => { const a = this.count(id, q); this.mark(id, a); return { userId: id, name: this.d.name(id), worth: a.worth, gainPercent: a.gainPercent }; }).sort((a, b) => b.worth - a.worth);
  }

  async trade(userId: string, o: Order): Promise<{ side: string; symbol: string; shares: number; price: number; money: number; gain: number | null; at: number; cash: number }> {
    this.need(userId);
    for (const v of [o.shares, o.money]) if (v !== undefined && !(Number.isFinite(v) && v > 0 && v <= 1e9)) throw bad('Give an amount above zero.');
    if (o.side === 'sell' && !this.held(userId).some(h => h.symbol === o.symbol)) throw new HomeError(409, `You have no ${o.symbol} to sell.`);
    const q = await this.one(o.symbol);
    // From here to the end nothing is waited for, so two orders at once cannot spend the same money.
    const { cash } = this.need(userId), have = this.held(userId).find(h => h.symbol === o.symbol) ?? { symbol: o.symbol, shares: 0, cost: 0 };
    const shares = o.all ? have.shares : o.shares !== undefined ? Math.round(o.shares * SH) : Number(BigInt(Math.round(o.money! * M)) * BigInt(SH) / BigInt(q.price));
    if (shares < 1) throw bad('That is too little to trade.');
    const money = amount(q.price, shares), now = this.now(); let gain: number | null = null;
    if (money < 1) throw bad('That is too little to trade.');
    if (o.side === 'buy') {
      if (money > cash) throw new HomeError(409, `That costs ${usd(money)}, and you have ${usd(cash)}.`);
      this.all(() => { this.put(userId, o.symbol, have.shares + shares, have.cost + money); this.book(userId, now, o, shares, q.price, money, null, cash - money); });
    } else {
      if (shares > have.shares) throw new HomeError(409, `You have ${count(have.shares)} ${o.symbol}, worth ${usd(amount(q.price, have.shares))}.`);
      const cost = shares === have.shares ? have.cost : Number(BigInt(have.cost) * BigInt(shares) / BigInt(have.shares)); gain = money - cost;
      this.all(() => { this.put(userId, o.symbol, have.shares - shares, have.cost - cost); this.book(userId, now, o, shares, q.price, money, gain, cash + money); });
    }
    this.d.changed();
    return { side: o.side, symbol: o.symbol, shares, price: q.price, money, gain, at: q.at, cash: this.need(userId).cash };
  }
  private put(userId: string, symbol: string, shares: number, cost: number) {
    if (!shares) this.d.store.run('DELETE FROM home_paper_held WHERE user_id = ? AND symbol = ?', userId, symbol);
    else this.d.store.run('INSERT INTO home_paper_held (user_id, symbol, shares, cost) VALUES (?,?,?,?) ON CONFLICT(user_id, symbol) DO UPDATE SET shares = excluded.shares, cost = excluded.cost', userId, symbol, shares, cost);
  }
  private book(userId: string, at: number, o: Order, shares: number, price: number, money: number, gain: number | null, cash: number) {
    this.d.store.run('UPDATE home_paper SET cash = ? WHERE user_id = ?', cash, userId);
    this.d.store.run('INSERT INTO home_paper_trades (user_id, at, side, symbol, shares, price, money, gain) VALUES (?,?,?,?,?,?,?,?)', userId, at, o.side, o.symbol, shares, price, money, gain);
  }
  history(userId: string, n = 10) { return this.d.store.all<{ at: number; side: string; symbol: string; shares: number; price: number; money: number; gain: number | null }>('SELECT at, side, symbol, shares, price, money, gain FROM home_paper_trades WHERE user_id = ? ORDER BY id DESC LIMIT ?', userId, Math.max(1, Math.min(100, Math.trunc(n) || 10))); }
  /** What the account was worth at the end of each day Atlas looked. */
  days(userId: string, n = 30) { return this.d.store.all<{ day: string; worth: number }>('SELECT day, worth FROM home_paper_days WHERE user_id = ? AND day >= ? ORDER BY day', userId, this.day(this.now() - n * 24 * HOUR)); }

  watched(userId: string): string[] { return this.d.store.all<{ symbol: string }>('SELECT symbol FROM home_paper_watch WHERE user_id = ? ORDER BY symbol', userId).map(x => x.symbol); }
  async watch(userId: string, symbols: string[]) {
    const room = () => { const now = this.watched(userId), add = symbols.filter(s => !now.includes(s)); if (now.length + add.length > 30) throw bad('Up to 30 stocks can be watched.'); return add; }, add = room();
    const q = await this.quotes(add), no = add.filter(s => !q.has(s)); if (no.length) throw new HomeError(404, `I found no price for ${no.join(', ')}. Check the short name of the stock.`);
    if (!this.d.may(userId)) return; room();                       // things may have changed while the prices were asked for
    for (const s of add) this.d.store.run('INSERT OR IGNORE INTO home_paper_watch (user_id, symbol) VALUES (?,?)', userId, s);
    this.d.changed();
  }
  unwatch(userId: string, symbols: string[]) { for (const s of symbols) this.d.store.run('DELETE FROM home_paper_watch WHERE user_id = ? AND symbol = ?', userId, s); this.d.changed(); }

  // ---------- once a day, after the market has closed in New York

  async tick() {
    if (this.busy || !this.ready()) return;
    const d = new Date(this.now()), hour = Number(d.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' })), week = d.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short' });
    if (hour < 17 || week === 'Sat' || week === 'Sun') return;
    const left = this.d.store.all<{ user_id: string }>('SELECT user_id FROM home_paper p WHERE EXISTS (SELECT 1 FROM home_paper_held h WHERE h.user_id = p.user_id)').filter(x => this.d.may(x.user_id) && this.closed.get(x.user_id) !== this.day());
    if (!left.length) return;
    this.busy = (async () => { for (const x of left) { this.closed.set(x.user_id, this.day()); await this.account(x.user_id).catch(() => { /* seen again tomorrow, or when somebody looks */ }); } })().finally(() => { this.busy = null; });
    await this.busy;
  }
  private closed = new Map<string, string>();
  startClock(everyMs = 10 * 60_000) { this.timer = setInterval(() => { this.tick().catch(() => {}); }, everyMs); this.timer.unref(); }
  async stop() { if (this.timer) clearInterval(this.timer); this.halt.abort(); await this.busy?.catch(() => {}); }

  // ---------- in a chat

  private stale(at: number) { return this.now() - at > 20 * 60_000 ? ` The market seems to be closed; this is the last price, from ${new Date(at).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.` : ''; }
  private quoteLine(q: Quote) { return `${q.symbol}: ${usd(q.price)}${q.before ? ` (${percent((q.price - q.before) / q.before * 100)} since the close before)` : ''}`; }
  private share = new Map<string, { from: number; n: number }>();
  /** One person cannot use up the prices of the whole house. */
  private take(userId: string, n: number) { const now = this.now(), s = this.share.get(userId), had = s && now - s.from < 60_000 ? s : { from: now, n: 0 }; if (userId !== 'owner' && had.n + n > EACH) throw new HomeError(429, 'That was a lot at once. Try again in a minute.'); had.n += n; this.share.set(userId, had); }
  async command(userId: string, text: string): Promise<string> {
    const [, w = '', rest = ''] = /^(\S*)\s*([\s\S]*)$/.exec(text.trim())!, word = w.toLowerCase();
    const list = () => { const l = [...new Set(rest.split(/[\s,]+/).filter(Boolean).map(readSymbol))]; if (l.length > 20) throw bad('Up to 20 at once.'); this.take(userId, l.length); return l; };
    switch (word) {
      case 'start': this.start(userId, /^over$/i.test(rest)); return `You have ${usd(START_MONEY * M)} of pretend money. Buy something: .paper buy $500 AAPL${this.ready() ? '' : '\nThe prices still need a free key from Alpaca, which the owner adds on the Home screen under Paper trading.'}`;
      case 'buy': case 'sell': {
        const o = readOrder(word, rest); this.take(userId, 1); const t = await this.trade(userId, o);
        return `${word === 'buy' ? 'Bought' : 'Sold'} ${count(t.shares)} ${t.symbol} at ${usd(t.price)} for ${usd(t.money)}${t.gain === null ? '' : `, a ${t.gain >= 0 ? 'gain' : 'loss'} of ${usd(Math.abs(t.gain))}`}. You have ${usd(t.cash)} left to spend.${this.stale(t.at)} Pretend money, real price.`;
      }
      case 'quote': case 'price': { const l = list(); if (!l.length) throw bad('Which stock? For example .paper quote AAPL MSFT'); const q = await this.quotes(l); return l.map(s => (q.has(s) ? this.quoteLine(q.get(s)!) : `${s}: no price found`)).join('\n'); }
      case 'watch': { if (rest) await this.watch(userId, list()); const l = this.watched(userId); if (!l.length) return 'You are not watching any stocks. For example .paper watch AAPL MSFT'; const q = await this.quotes(l); return ['Watching:', ...l.map(s => (q.has(s) ? this.quoteLine(q.get(s)!) : `${s}: no price right now`))].join('\n'); }
      case 'unwatch': this.unwatch(userId, list()); return 'Taken off your list.';
      case 'portfolio': case 'positions': case 'cash': {
        const a = await this.account(userId);
        return [`${this.d.name(userId)}: ${usd(a.worth)} in all (${percent(a.gainPercent)}), of which ${usd(a.cash)} is cash.`, ...a.positions.map(p => `${p.symbol}: ${count(p.shares)} worth ${usd(p.worth)}${p.gain === null ? ', no price right now' : ` (${signed(p.gain)})`}`)].join('\n');
      }
      case 'history': { this.need(userId); const l = this.history(userId, Number(rest) || 10); return l.length ? ['Your last trades:', ...l.map(t => `${new Date(t.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}: ${t.side === 'buy' ? 'bought' : 'sold'} ${count(t.shares)} ${t.symbol} at ${usd(t.price)}${t.gain === null ? '' : ` (${signed(t.gain)})`}`)].join('\n') : 'No trades yet.'; }
      case 'performance': { const n = Math.min(365, Number(/^\d+/.exec(rest)?.[0]) || 30), a = await this.account(userId), l = this.days(userId, n), was = l[0]; const diff = was ? a.worth - was.worth : 0; return was && l.length > 1 ? `Since ${was.day}: ${signed(diff)} (${percent(diff / was.worth * 100)}). Now ${usd(a.worth)}.` : `Now ${usd(a.worth)}, ${signed(a.gain)} since you started.`; }
      case 'leaderboard': case 'scores': { const b = await this.board(); return b.length ? ['Paper trading:', ...b.map((x, i) => `${i + 1}. ${x.name}: ${usd(x.worth)} (${percent(x.gainPercent)})`)].join('\n') : 'Nobody has started yet. Send .paper start'; }
      default: return '';
    }
  }
}
