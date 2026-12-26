// Things a household does together in a chat room: polls, and bets with play money on who wins a game.
// The play money is only a number in Atlas. It cannot be bought, paid out or spent.
import crypto from 'node:crypto';
import type { Store } from '../store.ts';
import { HomeError } from './search.ts';

const bad = (m: string) => new HomeError(400, m);
const clean = (s: string, n: number) => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const play = (n: number) => n.toLocaleString('en-US');

// ---------- polls

const OPEN = /^(?:\S+[,:]? )?(?:what|whats|what's|where|when|who|whom|whose|which|why|how)\b/i;
/** "Dinner? pizza or tacos", "pizza | tacos", "Shall we go?": the question and what can be chosen. */
export function readPoll(text: string): { question: string; options: string[] } {
  const lines = text.slice(0, 4000).split(/\r?\n/).map(x => clean(x, 300)).filter(Boolean);
  let question = '', options: string[];
  if (lines.length > 1) {
    // One in each line. The first is the question when it looks like one, or when a line of its own follows with all the choices.
    if (/[?:]$/.test(lines[0]) && lines.length > 2) { question = lines[0]; options = lines.slice(1); }
    else if (lines.length === 2 && split(lines[1]).length > 1) { question = lines[0]; options = split(lines[1]); }
    else options = lines;
  } else {
    let rest = lines[0] ?? '';
    const m = /^(.{1,300}?[?:])\s+(.+)$/.exec(rest); if (m) { question = m[1]; rest = m[2]; }
    options = split(rest);
    // "Kids, shall we go?" is a question with a name in front. "What do we watch, Up or Cars?" has its choices after the comma.
    if (!m && /\?$/.test(rest) && (options.length === 1 || (!/ or |\|/i.test(rest) && /^[^,]{1,30}, (?:shall|should|do|does|is|are|can|could|will|would|did|has|have|may)\b/i.test(rest)))) {
      if (OPEN.test(rest)) throw bad('Say what people can choose from too, for example: .poll Where shall we eat? Pizza place or diner');
      question = rest; options = ['Yes', 'No'];
    } else if (!m && options.length > 2 && OPEN.test(options[0]) && !rest.includes('|')) { question = options[0] + '?'; options = options.slice(1); }
    if (options[1] !== 'No' || options[0] !== 'Yes') options[options.length - 1] = options.at(-1)!.replace(/\s*\?$/, '');
  }
  return checked(question, options);
}
/** The first of these marks that is there splits. "and" never does: "fish and chips" is one thing. A comma inside a number is part of it. */
const split = (s: string) => (s.includes('|') ? s.split('|') : s.split(/,(?!\d{3}(?!\d))\s*(?:or\s+)?|\s+or\s+/i)).map(x => clean(x, 100)).filter(Boolean);
export function checked(q: string, list: string[]): { question: string; options: string[] } {
  const question = clean(q, 300).replace(/:$/, ''), options = list.map(o => clean(o, 100)).filter(Boolean);
  if (options.length < 2) throw bad('A poll needs at least two things to choose from, for example: .poll pizza or tacos');
  if (options.length > 10) throw bad('A poll can have up to 10 things to choose from.');
  if (options.some((o, i) => options.findIndex(x => same(x, o)) !== i)) throw bad('Two of the choices are the same.');
  return { question, options };
}

type Poll = { id: string; space: string; question: string; options: string[]; by: string };
type PollDeps = { store: Store; name: (userId: string) => string; changed: () => void; now?: () => number;
  /** Who in this room may vote, or null when that is not known. */
  could?: (space: string) => string[] | null };

/** One open poll in each room. It is wiped when it ends. */
export class Polls {
  private d: PollDeps;
  constructor(d: PollDeps) {
    this.d = d;
    d.store.db.exec(`CREATE TABLE IF NOT EXISTS home_polls (id TEXT PRIMARY KEY, space TEXT NOT NULL UNIQUE, question TEXT NOT NULL, options TEXT NOT NULL, by_user TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS home_votes (poll_id TEXT NOT NULL, user_id TEXT NOT NULL, choice INTEGER NOT NULL, PRIMARY KEY (poll_id, user_id));`);
  }
  get(space: string): Poll | null { const r = this.d.store.get<any>('SELECT * FROM home_polls WHERE space = ?', space); return r ? { id: r.id, space: r.space, question: r.question, options: JSON.parse(r.options), by: r.by_user } : null; }
  /** Everybody who may vote here, when that is known and there are at least two: then the poll closes by itself after the last vote. */
  private voters(space: string): string[] | null { const l = this.d.could?.(space) ?? null; return l && l.length > 1 ? l : null; }
  private need(space: string): Poll { const p = this.get(space); if (!p) throw new HomeError(409, 'No poll is open here. Start one with .poll pizza or tacos'); return p; }
  private votes(p: Poll) { return this.d.store.all<{ user_id: string; choice: number }>('SELECT user_id, choice FROM home_votes WHERE poll_id = ? ORDER BY rowid', p.id); }
  open(space: string, by: string, a: { question: string; options: string[] }): string {
    if (this.get(space)) throw new HomeError(409, 'A poll is open here already. End it first with .endpoll');
    this.d.store.run('INSERT INTO home_polls (id, space, question, options, by_user, at) VALUES (?,?,?,?,?,?)', crypto.randomBytes(6).toString('hex'), space, a.question, JSON.stringify(a.options), by, (this.d.now ?? Date.now)());
    this.d.changed();
    return `${a.question || 'A poll'}\n${a.options.map((o, i) => `${i + 1}. ${o}`).join('\n')}\nVote with .vote and the number. You can change your vote until ${this.voters(space) ? 'everyone here has voted, or ' : ''}someone sends .endpoll`;
  }
  /** A number, or the start of one choice. */
  vote(space: string, userId: string, said: string | number): string {
    if (typeof said === 'number') said = String(said);
    const p = this.need(space), t = clean(said, 100).replace(/^for\s+/i, ''); if (!t) return this.show(space);
    let i = /^\d{1,2}$/.test(t) && p.options[Number(t) - 1] ? Number(t) - 1 : p.options.findIndex(o => same(o, t));
    if (i < 0) { const like = p.options.map((o, n) => [o, n] as const).filter(([o]) => o.toLowerCase().startsWith(t.toLowerCase())); if (like.length === 1) i = like[0][1]; }
    if (!p.options[i]) throw bad(`That is not one of the choices. Vote with a number from 1 to ${p.options.length}.`);
    this.d.store.run('INSERT INTO home_votes (poll_id, user_id, choice) VALUES (?,?,?) ON CONFLICT(poll_id, user_id) DO UPDATE SET choice = excluded.choice', p.id, userId, i);
    this.d.changed();
    const line = `${this.d.name(userId)} votes for ${p.options[i]}.`, all = this.voters(space), had = new Set(this.votes(p).map(v => v.user_id));
    return all?.every(id => had.has(id)) ? `${line} That is everyone.\n\n${this.end(space)}` : `${line} ${this.count(p)}`;
  }
  private tally(p: Poll) { const v = this.votes(p); return p.options.map((text, i) => ({ text, voters: v.filter(x => x.choice === i).map(x => x.user_id) })); }
  private count(p: Poll) { const n = this.votes(p).length; return `${n} ${n === 1 ? 'vote' : 'votes'} so far.`; }
  private lines(p: Poll) { return this.tally(p).map((o, i) => `${i + 1}. ${o.text}: ${o.voters.length}${o.voters.length ? ` (${o.voters.map(v => this.d.name(v)).join(', ')})` : ''}`).join('\n'); }
  show(space: string): string { const p = this.need(space); return `${p.question || 'The poll'}\n${this.lines(p)}\nVote with .vote and the number.`; }
  end(space: string): string {
    const p = this.need(space), t = this.tally(p), most = Math.max(...t.map(o => o.voters.length)), top = t.filter(o => o.voters.length === most).map(o => o.text), said = `${p.question || 'The poll'}\n${this.lines(p)}\n${most ? (top.length === 1 ? `${top[0]} wins.` : `A tie between ${top.slice(0, -1).join(', ')} and ${top.at(-1)}.`) : 'Nobody voted.'}`;
    this.d.store.run('DELETE FROM home_votes WHERE poll_id = ?', p.id); this.d.store.run('DELETE FROM home_polls WHERE id = ?', p.id); this.d.store.scrub(); this.d.changed();
    return said;
  }
  removeFor(userId: string) { this.d.store.run('DELETE FROM home_votes WHERE user_id = ?', userId); this.d.store.run("UPDATE home_polls SET by_user = 'owner' WHERE by_user = ?", userId); }
  view(space: string) { const p = this.get(space); return p ? { question: p.question, options: this.tally(p) } : null; }
}

// ---------- bets

const START = 1000, REFILL = 100;
type Bet = { on: string; stake: number };
type BankDeps = { store: Store; name: (userId: string) => string; changed: () => void; now?: () => number };

/**
 * Play money, and bets on who wins the game that is on. A right bet doubles what was set, a wrong one loses it.
 * Nothing leaves the bank before the game is over, so a game that ends early, or Atlas closing, costs nobody anything.
 */
export class Bank {
  private d: BankDeps; private bets = new Map<string, Map<string, Bet>>();       // game, then person
  constructor(d: BankDeps) { this.d = d; d.store.db.exec('CREATE TABLE IF NOT EXISTS home_bank (user_id TEXT PRIMARY KEY, money INTEGER NOT NULL, filled TEXT NOT NULL);'); }
  private today() { const n = new Date((this.d.now ?? Date.now)()); return `${n.getFullYear()}-${n.getMonth() + 1}-${n.getDate()}`; }
  money(userId: string): number { return this.d.store.get<{ money: number }>('SELECT money FROM home_bank WHERE user_id = ?', userId)?.money ?? START; }
  private set(userId: string, money: number, filled = '') { this.d.store.run("INSERT INTO home_bank (user_id, money, filled) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET money = excluded.money, filled = CASE WHEN excluded.filled = '' THEN filled ELSE excluded.filled END", userId, money, filled); }
  private staked(userId: string, but = ''): number { let n = 0; for (const [g, m] of this.bets) if (g !== but) n += m.get(userId)?.stake ?? 0; return n; }
  /** Somebody who lost it all gets a little new money, once a day. */
  private refill(userId: string): string {
    const day = this.today(), had = this.d.store.get<{ filled: string }>('SELECT filled FROM home_bank WHERE user_id = ?', userId)?.filled;
    if (this.money(userId) >= 10 || this.staked(userId) || had === day) return '';
    this.set(userId, REFILL, day); this.d.changed(); return ` Your bank was empty, so here are ${REFILL} new Atlas Bucks.`;
  }
  place(game: string, userId: string, on: string, amount: number | 'all'): string {
    const extra = this.refill(userId), free = this.money(userId) - this.staked(userId, game), stake = amount === 'all' ? free : amount;
    if (free < 1) throw bad('You have nothing left to bet with. There is a little new money tomorrow.');
    if (!Number.isInteger(stake) || stake < 1) throw bad('Bet a whole number, for example .bet 50 on Sam');
    if (stake > free) throw bad(`You have ${play(free)} Atlas Bucks to bet with.`);
    const m = this.bets.get(game) ?? new Map<string, Bet>(); this.bets.set(game, m); m.set(userId, { on, stake }); this.d.changed();
    return `${this.d.name(userId)} bets ${play(stake)} on ${on === userId ? 'themselves' : this.d.name(on)}. A right bet doubles it.${extra}`;
  }
  /** winners: null when the game ended without a result, and then every bet goes back, except that of whoever ended it (quitter). Gives one line for each bet, or ''. */
  settle(game: string, winners: string[] | null, quitter = ''): string {
    const m = this.bets.get(game); this.bets.delete(game); if (!m?.size) return '';
    const quit = winners ? undefined : m.get(quitter);
    if (quit) { this.set(quitter, Math.max(0, this.money(quitter) - quit.stake)); this.d.changed(); return `${this.d.name(quitter)} ended the game and loses the bet of ${play(quit.stake)}.${m.size > 1 ? ' The other bets go back.' : ''}`; }
    if (!winners?.length) return 'Nobody won, so every bet goes back.';
    const out = ['The bets:'];
    this.d.store.db.exec('BEGIN');
    try { for (const [id, b] of m) { const won = winners.includes(b.on), now = Math.max(0, this.money(id) + (won ? b.stake : -b.stake)); this.set(id, now); out.push(`${this.d.name(id)} ${won ? 'wins' : 'loses'} ${play(b.stake)} and has ${play(now)}`); } this.d.store.db.exec('COMMIT'); }
    catch (e) { this.d.store.db.exec('ROLLBACK'); throw e; }
    this.d.changed();
    return out.join('\n');
  }
  of(game: string): { userId: string; on: string; stake: number }[] { return [...(this.bets.get(game) ?? [])].map(([userId, b]) => ({ userId, ...b })); }
  show(game: string): string { const l = this.of(game); return l.length ? ['The bets on this game:', ...l.map(b => `${this.d.name(b.userId)}: ${play(b.stake)} on ${this.d.name(b.on)}`)].join('\n') : 'Nobody has bet on this game yet. For example: .bet 50 on Sam'; }
  list(ids: string[]) { return ids.map(userId => ({ userId, name: this.d.name(userId), money: this.money(userId) })).sort((a, b) => b.money - a.money); }
  text(userId: string, ids: string[]): string { const extra = this.refill(userId); return ['Atlas Bucks, which are play money:', ...this.list(ids).map((x, i) => `${i + 1}. ${x.name}: ${play(x.money)}`), ...(extra ? [extra.trim()] : [])].join('\n'); }
  reset() { this.bets.clear(); this.d.store.run('DELETE FROM home_bank'); this.d.changed(); }
  removeFor(userId: string) { this.d.store.run('DELETE FROM home_bank WHERE user_id = ?', userId); for (const m of this.bets.values()) { m.delete(userId); for (const [k, b] of m) if (b.on === userId) m.delete(k); } }
}

/** "50 on Sam", "all", "100 Sam": how much, and the name, or '' for the person themselves. */
export function readBet(text: string): { amount: number | 'all'; on: string } {
  const m = /^\$?(all(?: in)?|\d{1,3}(?:,\d{3})+|\d{1,10})(?:\s+(?:atlas\s+)?(?:bucks?|points?|dollars?))?(?:\s+(?:(?:on|to|for)\s+)?(\D.*))?$/i.exec(clean(text, 200).replace(/[\s.!]+$/, ''));
  if (!m) throw bad('Bet like this: .bet 50 on Sam, or .bet all on me');
  return { amount: /^all/i.test(m[1]) ? 'all' : Number(m[1].replace(/,/g, '')), on: (m[2] ?? '').replace(/^(?:me|myself)$/i, '').trim() };
}
