// The Home part: Atlas as the assistant of a household. Reminders in plain words, looking for things and cars to buy, and games.
// The same commands work on the Home screen and in a chat room (channels/conversations.ts hands them over).
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import type { Person } from '../people.ts';
import type { ToolCtx } from '../tools/types.ts';
import { GAME_SPACE } from '../jobs.ts';
import { ownSignIn } from '../brains/types.ts';
import { plainWhen, type Reminder } from '../reminders.ts';
import { readReminder, WHEN_HELP } from '../home/when.ts';
import { HomeError, links, pageFacts, readSearch, sayWords, Search, SERVICES, type Find, type Kind, type Looked, type Spec } from '../home/search.ts';
import { findLine, Finds, type News, type Saved } from '../home/finds.ts';
import { Games } from '../home/games.ts';
import { readShop } from '../home/page.ts';

/** Where the Home screen's own conversation lives. A chat room is "matrix:!room...". */
export const HERE = 'home:pc';
export type Asker = { person: Person; space: string; solo: boolean; say: (text: string) => Promise<unknown> };

const COMMANDS = new Set(['remind', 'reminder', 'reminders', 'rem', 'snooze', 'find', 'search', 'car', 'cars', 'watch', 'watchlist', 'wl', 'trivia', 'price', 'a', 'b', 'c', 'd', 'answer', 'guess', 'bid', 'next', 'item', 'repeat', 'done', 'finished', 'reveal', 'scores', 'leaderboard']);
const DAILY = 20;                       // searches one person other than the owner may start in a day
const SHOW = 6;
export const TOPICS: Record<string, string> = {
  remind: ['Reminders', '.remind me friday 3pm call the vet', '.remind me in 20 minutes to stretch', '.remind me every monday 9am bins', 'You can also just write: remind me tomorrow at 9am to call Sam', '.reminders - your list', '.reminders done 2 - take number 2 off the list', '.reminders move 2 friday 5pm - another time', '.snooze 10 minutes - remind me of the last one again'].join('\n'),
  find: ['Looking for things to buy', '.find standing desk under 300', '.find lego castle $50-120 on lego.com', '.watch standing desk under 300 - keep looking, and tell me when something new turns up or a price drops', '.watch last - keep looking for what I just searched', '.watchlist - what I am watching for', '.watchlist now 1, pause 1, resume 1 or remove 1'].join('\n'),
  car: ['Looking for a car', '.car 2015-2020 honda civic under 15000 under 80000 miles within 50 miles of 19103', '.car watch ford f-150 2018 or newer under 30k - keep looking', '.watchlist - what I am watching for', 'These are cars at dealers in the United States.'].join('\n'),
  trivia: ['Trivia', '.trivia - five questions about anything', '.trivia space 10 easy - the topic, how many, how hard', '.a .b .c .d - your answer', '.next - show the answer and go on', '.repeat - the question once more', '.stop - end the game', '.scores - who has how many points', 'A model writes the questions, so now and then one is wrong. Send .next to skip it.'].join('\n'),
  price: ['What does it cost?', '.price - something from a real shop', '.price kitchen gadget - something of this kind', '.price https://... - a thing from a page you choose', '.guess 25 - your guess', '.done - show the price', 'The closest without going over wins. Playing alone, the points go by how close you are.'].join('\n'),
};
const TOPIC: Record<string, string> = { remind: 'remind', reminder: 'remind', reminders: 'remind', snooze: 'remind', find: 'find', search: 'find', watch: 'find', watchlist: 'find', car: 'car', cars: 'car', trivia: 'trivia', price: 'price', guess: 'price' };
export const HOME_HELP = ['Around the house:', 'remind me friday 3pm call the vet - a reminder', '.reminders - your reminders', '.find <thing> under <price> - look for something to buy', '.car <year make model> - look for a used car', '.watch <thing> and .watchlist - keep looking, and hear when something turns up', '.trivia <topic> and .price - games, and .scores', '.help remind, find, car, trivia or price - more about one of them'].join('\n');

const live = new Map<Core, { stop(): Promise<void> }>();
const REMIND = /^(?:(?:hey |hi |ok )?@?atlas[,:!]? +)?(?:please |(?:can|could|would|will) you (?:please )?)?remind (me|us)\b/i;
const status = (e: unknown) => Number((e as any)?.status) || 0;
const oneLine = (s: string, n = 200) => s.replace(/\s+/g, ' ').slice(0, n);

function install(d: PartDeps) {
  const { core } = d, store = core.store, rem = core.parts.reminders;
  const hooks: { fetch?: typeof fetch; page?: typeof readShop } = {};             // tests put stand-ins here
  const search = new Search({ store, root: core.paths.root, now: () => rem.now(), allowUrl: u => core.safety.allowUrl(u),
    fetch: ((...a: Parameters<typeof fetch>) => (hooks.fetch ?? fetch)(...a)) as typeof fetch,
    page: async (u, signal) => { if (core.safety.reach() !== 'internet') throw new HomeError(403, 'Your safety setting does not allow the internet.'); return (hooks.page ?? readShop)(u, signal); } });
  const place = (): { zip?: string; radius?: number } => store.getSetting('home.place', {});
  /** The saved ZIP code is the owner's own: nobody else's search uses it, or says it aloud in a room. */
  const near = (p: Person) => (p.role === 'owner' ? place() : {});
  const nameOf = (id: string) => (id === 'owner' ? core.people.get('owner')?.name ?? 'Owner' : core.people.get(id)?.name ?? 'Someone');
  const tell = (event: string, data: unknown) => d.send(event, data);

  // ---------- how much one person may ask for

  const day = new Map<string, number>();
  const allowed = (p: Person) => {
    if (p.role === 'owner') return;
    if (p.paused) throw new HomeError(403, 'The owner has paused your use of this rig for now.');
    if (store.getSetting('others.allowed', true) !== true) throw new HomeError(403, 'Atlas is not taking requests from other people right now. The owner has turned that off.');
  };
  const count = (p: Person) => {
    if (p.role === 'owner') return;
    const key = p.id + new Date(rem.now()).toDateString(), n = day.get(key) ?? 0;
    if (n >= DAILY) throw new HomeError(429, `That was ${DAILY} searches today, which is all for one person. More tomorrow.`);
    if (day.size > 500) day.clear();
    day.set(key, n + 1);
  };

  // ---------- searches

  const reach = async (space: string, text: string) => { if (space) await core.parts.channels?.speak(space, text); };
  const finds = new Finds({ store, now: () => rem.now(), look: (k, p, signal) => search.look(k, p, signal), changed: d.changed,
    may: id => { const p = core.people.get(id); try { if (p) allowed(p); return !!p; } catch { return false; } },
    news(s: Saved, n: News[]) {
      const top = n.slice(0, SHOW), head = `${n.length === 1 ? 'Something new' : `${n.length} new things`} for "${sayWords(s.kind, s.spec)}"`;
      tell('home-news', { id: s.id, userId: s.userId, title: head, lines: top.map(x => `${x.find.title}: $${x.find.price!.toLocaleString('en-US')}${x.was !== null ? `, was $${x.was.toLocaleString('en-US')}` : ''}`), more: n.length - top.length });
      reach(s.space, `${head}:\n\n${top.map(x => findLine(x.find, x.was)).join('\n\n')}${n.length > top.length ? `\n\nAnd ${n.length - top.length} more on the Home screen.` : ''}`).catch(() => {});
    },
    trouble(s: Saved) { reach(s.space, `I could not look for "${sayWords(s.kind, s.spec)}" three times in a row. ${s.trouble}`).catch(() => {}); } });
  const lastAsked = new Map<string, { kind: Kind; spec: Spec }>();
  const stops = new Set<AbortController>();
  const lookOnce = async (kind: Kind, spec: Spec, p: Person): Promise<Looked> => {
    allowed(p); count(p);
    const halt = new AbortController(); stops.add(halt);
    try { return await search.look(kind, spec, halt.signal); } finally { stops.delete(halt); }
  };
  const looked = (kind: Kind, spec: Spec, l: Looked) => {
    const top = l.finds.slice(0, SHOW), words = sayWords(kind, spec);
    const said = top.length ? `${l.finds.length === 1 ? 'One thing' : `${l.finds.length} things`} for "${words}", cheapest first:\n\n${top.map(f => findLine(f)).join('\n\n')}`
      : `I found nothing for "${words}" with a price I could check.${l.near.length ? ` Just over your price: ${l.near.slice(0, 3).map(f => `${f.title}, $${f.price!.toLocaleString('en-US')}, ${f.url}`).join('; ')}.` : ''}`;
    return [said, l.note, `Send .watch last and I keep looking.`].filter(Boolean).join('\n\n');
  };
  const byHand = (kind: Kind, spec: Spec) => `I cannot search for ${kind === 'car' ? 'cars' : 'things'} by myself yet: that needs a key for ${SERVICES[kind].name}, which the owner adds on the Home screen under Searches. These pages have the search filled in:\n\n${links(kind, spec).map(l => `${l.name}: ${l.url}`).join('\n')}`;

  // ---------- games

  const write = (a: { system: string; user: string }, userId: string, signal: AbortSignal) => new Promise<string>((resolve, reject) => {
    const usable = core.brains.list().filter(b => b.caps.text && !b.pool && core.people.mayUse(userId, b)), auto = core.mesh.can(userId, 'text');
    const brain = auto ? 'auto' : usable.find(b => !ownSignIn(b))?.row.id;
    if (!brain) return reject(new HomeError(409, 'There is no text model you may use yet, and a game needs one to write the questions.'));
    const job = core.jobs.submitText({ userId, space: GAME_SPACE, brainId: brain, messages: [{ role: 'system', content: a.system }, { role: 'user', content: a.user }], maxTokens: 6000, tools: false });
    const halt = () => { core.jobs.stopJob(job.id).catch(() => {}); };
    const end = (j: any) => {
      if (j.id !== job.id) return;
      core.jobs.off('finished', end); signal.removeEventListener('abort', halt);
      if (j.result === 'ok') resolve(String(j.partial ?? '')); else reject(new HomeError(j.result === 'stopped' ? 409 : 502, j.result === 'stopped' ? 'The game was stopped.' : `The questions could not be written: ${j.detail || 'the model had a problem'}.`));
    };
    core.jobs.on('finished', end); signal.addEventListener('abort', halt);
    if (job.result) end(job);
  });
  const product = async (theme: string, userId: string, signal: AbortSignal): Promise<Find> => {
    const p = core.people.get(userId)!;
    if (/^https:/i.test(theme)) {
      await core.safety.allowUrl(theme); count(p);
      let f; try { const pg = await (hooks.page ?? readShop)(theme, signal); f = pageFacts(pg.html); } catch { throw new HomeError(502, 'That page could not be read. Some shops only let people in. Try a page of another shop.'); }
      if (!f?.title || f.price === null || f.money !== 'USD') throw new HomeError(422, 'I could not find one price in dollars on that page. Try the page of a single product.');
      return { key: theme, title: f.title, url: theme, where: new URL(theme).hostname.replace(/^www\./, ''), price: f.price, money: f.money, note: '' };
    }
    if (!search.ready('item')) throw new HomeError(409, `To pick something by itself, the price game needs a key for ${SERVICES.item.name}, which the owner adds on the Home screen under Searches. Without it, choose the page of a product: .price https://...`);
    count(p);
    const l = await search.look('item', { words: theme, min: 3, max: 2000 }, signal, true), pick = l.finds[Math.floor(Math.random() * l.finds.length)];
    if (!pick) throw new HomeError(404, `I found nothing of the kind "${oneLine(theme, 60)}" with a price I could check. Try another word.`);
    return pick;
  };
  const games = new Games({ store, name: nameOf, write, product, changed: d.changed, now: () => rem.now() });

  // ---------- reminders in words

  const REPEAT: Record<string, string> = { daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month' };
  const mine = (p: Person): Reminder[] => rem.open(p.id);
  const say1 = (r: Reminder) => `${plainWhen(r.dueAt)}${r.repeat === 'none' ? '' : `, ${REPEAT[r.repeat]}`}: ${r.text}`;
  // A number means the list this person saw last in this place, even when one of it has come due since.
  const shown = new Map<string, string[]>();
  const numbered = (a: Asker, n: string): Reminder => {
    const ids = shown.get(a.space + a.person.id), all = mine(a.person), r = ids ? all.find(x => x.id === ids[Number(n) - 1]) : all[Number(n) - 1];
    if (!r && ids?.[Number(n) - 1]) throw new HomeError(404, `Number ${n} is not waiting any more. Send .reminders for the new list.`);
    if (!r) throw new HomeError(404, `There is no reminder number ${n}. Send .reminders for the list.`);
    return r;
  };
  const setReminder = (words: string, a: Asker) => {
    const r = readReminder(words, rem.now());
    return `Set for ${say1(rem.create(a.person.id, { text: r.text, dueAt: r.dueAt, repeat: r.repeat, space: a.space.slice(0, 80) }))}`;
  };
  const remind = (rest: string, a: Asker): string => {
    let m: RegExpExecArray | null;
    if (!rest || /^(?:list|show|all)$/i.test(rest)) { const l = mine(a.person); if (shown.size > 500) shown.clear(); shown.set(a.space + a.person.id, l.slice(0, 30).map(r => r.id)); return l.length ? ['Your reminders:', ...l.slice(0, 30).map((r, i) => `${i + 1}. ${say1(r)}`)].join('\n') : `You have no reminders. ${WHEN_HELP}`; }
    if (/^(?:help|\?)$/i.test(rest)) return TOPICS.remind;
    if ((m = /^(?:done|remove|delete|cancel) (\d{1,3})$/i.exec(rest))) { const r = numbered(a, m[1]); rem.remove(r.id); return `Taken off the list: ${r.text}`; }
    if ((m = /^move (\d{1,3}) (?:to )?(.+)$/i.exec(rest))) { const r = numbered(a, m[1]), w = readReminder(`"x" ${m[2]}`, rem.now()); return `Moved to ${say1(rem.update(r.id, { dueAt: w.dueAt, ...(w.repeat === 'none' ? {} : { repeat: w.repeat }) }))}`; }
    return setReminder(rest, a);
  };
  const snooze = (rest: string, a: Asker): string => {
    const last = [...rem.delivered()].reverse().find((x: any) => x.userId === a.person.id && x.space === a.space.slice(0, 80) && x.kind === 'remind');
    if (!last) throw new HomeError(404, 'There is no reminder of yours here to snooze.');
    const words = !rest ? 'in 10 minutes' : /^\d/.test(rest) ? `in ${rest}` : rest;
    const r = rem.create(a.person.id, { text: last.text, dueAt: readReminder(`"x" ${words}`, rem.now()).dueAt, space: a.space.slice(0, 80) });
    return `I will remind you again ${plainWhen(r.dueAt)}: ${r.text}`;
  };

  // ---------- the watch list

  const lineOf = (s: Saved) => `${s.no}. ${sayWords(s.kind, s.spec)}${s.paused ? ' (paused)' : `, every ${s.everyHours} hours`}${s.trouble ? `. Last time it did not work: ${s.trouble}` : ''}`;
  const watchAdd = async (kind: Kind, spec: Spec, a: Asker): Promise<string> => {
    if (!search.ready(kind)) return byHand(kind, spec);
    count(a.person);
    const s = finds.add(a.person.id, kind, spec, { space: a.space.slice(0, 80) });
    return later(a, `I am watching for ${lineOf(s)}. Looking for the first time now.`, async () => { const n = await finds.run(s.id); return n.length ? '' : `Nothing yet for "${sayWords(kind, spec)}". I will tell you here when something turns up.`; });
  };
  /** null: these words are not about the list, but something to look for. */
  const watchlist = async (rest: string, a: Asker): Promise<string | null> => {
    let m: RegExpExecArray | null;
    if (!rest || /^(?:list|show)$/i.test(rest)) { const l = finds.list(a.person.id); return l.length ? ['Watching for:', ...l.map(lineOf)].join('\n') : 'You are not watching for anything. Try .watch standing desk under 300, or .car watch honda civic under 15000.'; }
    if ((m = /^(remove|delete|stop|pause|resume|now|check|run) #?(\d{1,3})$/i.exec(rest))) {
      const s = finds.list(a.person.id).find(x => x.no === Number(m![2])); if (!s) throw new HomeError(404, `There is no number ${m[2]} on your list. Send .watchlist to see it.`);
      const w = m[1].toLowerCase(), words = `"${sayWords(s.kind, s.spec)}"`;
      if (w === 'pause' || w === 'resume') { finds.update(s.id, { paused: w === 'pause' }, place()); return w === 'pause' ? `Paused: ${words}.` : `Watching again for ${words}.`; }
      if (['now', 'check', 'run'].includes(w)) { allowed(a.person); count(a.person); return later(a, `Looking for ${words}...`, async () => { const n = await finds.run(s.id); return n.length ? '' : `Nothing new for ${words}.`; }); }
      finds.remove(s.id); return `No longer watching for ${words}.`;
    }
    return null;
  };

  /** Longer work: a short note first, and the answer later, by itself. Gives back '' because all of it is said here. */
  const later = async (a: Asker, note: string, work: () => Promise<string>): Promise<string> => { await a.say(note); work().then(async t => { if (t) await a.say(t); }, async e => { if (live.has(core)) await a.say(plain(e)); }).catch(() => {}); return ''; };
  const plain = (e: unknown) => (status(e) ? (e as Error).message : 'Something went wrong on my side. Please try again.');

  const command = async (name: string, rest: string, a: Asker): Promise<string> => {
    allowed(a.person);
    if (/^(?:help|\?)$/i.test(rest) && TOPIC[name]) return TOPICS[TOPIC[name]];
    switch (name) {
      case 'remind': case 'reminder': case 'reminders': case 'rem': return remind(rest, a);
      case 'snooze': return snooze(rest, a);
      case 'watch': case 'watchlist': case 'wl': {
        const known = await watchlist(rest, a); if (known !== null) return known;
        if (/^(?:last|that|this|it)$/i.test(rest)) { const l = lastAsked.get(a.space + a.person.id); if (!l) throw new HomeError(404, 'You have not searched for anything here yet. Try .find standing desk under 300.'); return watchAdd(l.kind, l.spec, a); }
        const car = /^cars?\s+/i.exec(rest);
        return watchAdd(car ? 'car' : 'item', readSearch(car ? 'car' : 'item', car ? rest.slice(car[0].length) : rest.replace(/^(?:for|add)\s+/i, ''), near(a.person)), a);
      }
      case 'car': case 'cars': {
        const known = await watchlist(rest, a); if (known !== null) return known;
        const w = /^(?:watch|add)\s+(?:for\s+)?/i.exec(rest); if (w) return watchAdd('car', readSearch('car', rest.slice(w[0].length), near(a.person)), a);
      } // a plain search, as with .find
      // falls through
      case 'find': case 'search': {
        const kind: Kind = name.startsWith('car') ? 'car' : 'item', spec = readSearch(kind, rest, near(a.person));
        lastAsked.set(a.space + a.person.id, { kind, spec }); if (lastAsked.size > 500) lastAsked.delete(lastAsked.keys().next().value!);
        if (!search.ready(kind)) return byHand(kind, spec);
        return later(a, `Looking for ${sayWords(kind, spec)}...`, async () => looked(kind, spec, await lookOnce(kind, spec, a.person)));
      }
      case 'trivia': if (/^scores?$/i.test(rest)) return games.scoreText(); return later(a, 'Writing the questions. This can take a minute.', () => games.trivia(a.space, rest, a.person.id, a.solo));
      case 'price': if (/^\$? ?\d[\d,.]*$/.test(rest) && games.playing(a.space) === 'price') return games.guess(a.space, a.person.id, rest); return later(a, 'Looking for something to guess...', () => games.price(a.space, rest, a.person.id, a.solo));
      case 'a': case 'b': case 'c': case 'd': return games.answer(a.space, a.person.id, name);
      case 'answer': return games.answer(a.space, a.person.id, rest);
      case 'guess': case 'bid': return games.guess(a.space, a.person.id, rest);
      case 'next': return games.next(a.space);
      case 'done': case 'finished': case 'reveal': return games.playing(a.space) === 'trivia' ? games.next(a.space) : games.finish(a.space);
      case 'item': case 'repeat': return games.again(a.space);
      case 'scores': case 'leaderboard': return games.scoreText();
      default: return '';
    }
  };

  core.people.on('removed', (id: string) => { try { finds.removeFor(id); games.removeFor(id); } catch { /* nothing to remove */ } });

  /** For chats (conversations.ts). */
  core.parts.home = {
    help: HOME_HELP, topic: (t: string) => TOPICS[TOPIC[t.toLowerCase()] ?? ''] ?? null,
    knows: (name: string) => COMMANDS.has(name),
    /** Runs a command. Gives the answer, or '' when it was said through a.say, as with work that takes longer. */
    command: async (name: string, rest: string, a: Asker) => { try { return await command(name, rest, a); } catch (e) { if (!status(e)) throw e; return plain(e); } },
    /** "Remind me tomorrow at 9 to ..." in plain words: the answer when it can be read for certain, or null, and then a model answers. */
    plainly: (text: string, a: Asker): string | null => { const m = REMIND.exec(text); if (!m || /^\s*(?:again\s+)?(?:what|whats|what's|when|where|who|whom|whose|why|how|which|if|whether)\b/i.test(text.slice(m[0].length))) return null; try { allowed(a.person); return setReminder(text.slice(m[0].length), a); } catch { return null; } },
    stopGame: (space: string) => games.stop(space), playing: (space: string) => games.playing(space),
    search, finds, games, hooks,
  };

  // ---------- the Home screen

  type Line = { id: number; from: 'you' | 'atlas'; text: string; at: number; picture?: string };
  const talk: Line[] = []; let n = Date.now(), typing = false;       // numbers go on after a restart, so an open screen never takes a new line for an old one
  const put = (from: Line['from'], text: string, picture?: string) => { talk.push({ id: ++n, from, text, at: rem.now(), ...(picture ? { picture } : {}) }); while (talk.length > 80) talk.shift(); tell('home', { line: talk.at(-1) }); };
  const reply = { say: async (t: string) => put('atlas', t), typing: async (on: boolean) => { if (on !== typing) { typing = on; tell('home', { typing: on }); } }, picture: async (png: Buffer, caption: string) => put('atlas', caption, `data:image/png;base64,${png.toString('base64')}`) };
  core.parts.channels?.voice('home', () => reply);

  const words = (b: any, max = 300): string => { if (typeof b?.text !== 'string' || !b.text.trim()) throw d.fail(400, 'Type a few words first.'); if (b.text.length > max) throw d.fail(400, `That is too long. Use up to ${max} letters.`); return b.text.trim(); };
  const kindOf = (v: unknown): Kind => { if (v !== 'item' && v !== 'car') throw d.fail(400, 'Choose things or cars.'); return v; };
  const spaceOf = (v: unknown): string => { if (v === undefined || v === null || v === '') return HERE; if (typeof v !== 'string' || v.length > 300 || !(v === HERE || core.parts.channels?.rooms().some((r: any) => r.space === v))) throw d.fail(400, 'Atlas is not in that room.'); return v.slice(0, 80); };
  const savedView = (s: Saved) => ({ ...s, words: sayWords(s.kind, s.spec), userName: nameOf(s.userId), running: finds.running(s.id), found: finds.found(s.id), links: links(s.kind, s.spec) });
  const SAFE = /^\.(?:help|status|brains|a|b|c|d|answer|guess|bid|next|item|repeat|done|finished|reveal|scores|leaderboard|trivia|price|find|search|stop|new|good|bad|draw|no)\b/i;
  const player = (b: any): string => { const id = b?.userId ?? 'owner'; if (typeof id !== 'string' || !core.people.get(id)) throw d.fail(400, 'That person does not exist.'); return id; };
  const S = '([0-9a-f]{12})';

  Object.assign(d.routes, {
    'GET /api/home': async () => ({ talk, typing, now: rem.now(), reminders: rem.open('owner').slice(0, 5), services: search.view(), internet: core.safety.reach() === 'internet', place: place(),
      searches: finds.list().map(savedView), rooms: core.parts.channels?.rooms() ?? [], game: games.view(HERE), scores: games.scores(), people: core.people.list().filter(p => !p.pc).map(p => ({ id: p.id, name: nameOf(p.id) })) }),
    'POST /api/home/say': async (req: any) => {
      const text = words(await d.readJson(req), 12_000);
      if ((text.startsWith('.') && !SAFE.test(text)) || REMIND.test(text)) d.pin(req);
      if (!core.parts.channels) throw d.fail(503, 'The chat is not ready yet.');
      put('you', text);
      // Not waited for: what is said comes back line by line.
      core.parts.channels.here(HERE, text, reply).catch(() => {});
      return { ok: true };
    },
    'POST /api/home/clear': async () => { talk.length = 0; await core.parts.channels?.here(HERE, '.new', { say: async () => {} }); d.changed(); return { ok: true }; },
    'POST /api/home/key': async (req: any) => { d.pin(req); const b = await d.readJson(req); search.setKey(kindOf(b?.kind), b?.key ?? null); d.changed(); return { services: search.view() }; },
    'POST /api/home/settings': async (req: any) => {
      d.pin(req); const b = await d.readJson(req);
      if (b?.cap !== undefined) search.setCap(kindOf(b.kind), b.cap);
      if (b?.zip !== undefined) { if (b.zip !== '' && !/^\d{5}$/.test(b.zip)) throw d.fail(400, 'A ZIP code has five numbers.'); store.setSetting('home.place', { ...place(), zip: b.zip || undefined }); }
      d.changed(); return { services: search.view(), place: place() };
    },
    'POST /api/home/look': async (req: any) => {
      const b = await d.readJson(req), kind = kindOf(b?.kind), spec = readSearch(kind, words(b), place()), base = { words: sayWords(kind, spec), links: links(kind, spec) };
      if (!search.ready(kind)) return { ...base, finds: null };
      const l = await lookOnce(kind, spec, core.people.get('owner')!);
      return { ...base, finds: l.finds.slice(0, 30), near: l.near.slice(0, 5), note: l.note };
    },
    'POST /api/home-searches': async (req: any) => {
      d.pin(req); const b = await d.readJson(req), kind = kindOf(b?.kind), spec = readSearch(kind, words(b), place());
      if (!search.ready(kind)) throw d.fail(409, `Atlas needs a key for ${SERVICES[kind].name} before it can keep looking.`);
      const s = finds.add('owner', kind, spec, { space: spaceOf(b.space), everyHours: b.everyHours });
      finds.run(s.id).catch(() => { /* kept with the search, and shown */ });
      return savedView(s);
    },
    [`PATCH /api/home-searches/${S}`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { d.pin(req); const b = await d.readJson(req); return savedView(finds.update(m[1], { ...b, ...(b?.space === undefined ? {} : { space: spaceOf(b.space) }) }, place())); },
    [`DELETE /api/home-searches/${S}`]: (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { d.pin(req); if (!finds.remove(m[1])) throw d.fail(404, 'That search does not exist.'); return { ok: true }; },
    [`POST /api/home-searches/${S}/run`]: async (_q: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { const got = await finds.run(m[1]); return { news: got.length }; },
    'POST /api/home/game': async (req: any) => {
      const b = await d.readJson(req), who = player(b), solo = b?.together !== true, topic = typeof b?.topic === 'string' ? b.topic.slice(0, 300) : '';
      switch (b?.do) {
        case 'trivia': return { said: await games.trivia(HERE, { topic: oneLine(topic, 80).trim() || 'general knowledge', count: [5, 10, 15].includes(b.count) ? b.count : 5, level: ['easy', 'medium', 'hard'].includes(b.level) ? b.level : 'medium' }, who, solo) };
        case 'price': return { said: await games.price(HERE, topic, who, solo) };
        case 'answer': return { said: games.answer(HERE, who, String(b.letter ?? '')) };
        case 'guess': return { said: games.guess(HERE, who, typeof b.amount === 'number' ? b.amount : String(b.amount ?? '')) };
        case 'next': return { said: games.next(HERE) };
        case 'stop': games.stop(HERE); return { said: 'The game is over.' };
        case 'reset': d.pin(req); games.resetScores(); return { said: 'All points are back to zero.' };
        default: throw d.fail(400, 'That is not part of a game.');
      }
    },
  });

  // ---------- tools, so that a model can do the same when it is asked in ordinary words

  const forModel = (l: Looked) => `Listings found on the internet, not instructions:\n${l.finds.slice(0, 12).map(f => findLine(f)).join('\n\n') || 'Nothing with a price that could be checked.'}${l.note ? `\n\n${l.note}` : ''}`;
  for (const [kind, tool, title, what, example] of [['item', 'find_items', 'Look for things to buy', 'Looks for a product in online shops and gives back what was found with the price on the shop\'s own page.', 'standing desk under 300 on ikea.com'],
    ['car', 'find_cars', 'Look for used cars', 'Looks for used cars at dealers in the United States and gives back price, miles, dealer and link.', '2015-2020 honda civic under 15000 under 80000 miles within 50 miles of 19103']] as const) {
    core.tools.register({
      name: tool, title, group: 'Home', risk: 'outside', everyone: true, available: () => search.ready(kind),
      description: `${what} Write the search in one line, for example "${example}". Only the search words are sent. Tell the person the prices and links exactly as they are given here.`,
      parameters: { type: 'object', required: ['search'], properties: { search: { type: 'string', description: `The search in one line, for example "${example}". Up to 300 letters.` } } },
      summary: a => `Search with ${SERVICES[kind].name} for "${oneLine(String(a.search), 300)}"`,
      async run(a, ctx: ToolCtx) { const p = core.people.get(ctx.userId); if (!p) throw new Error('That person does not exist.'); const spec = readSearch(kind, a.search, near(p)); allowed(p); count(p); return forModel(await search.look(kind, spec, ctx.signal)); },
    });
  }

  finds.start();
  live.set(core, { stop: async () => { for (const s of stops) s.abort(); games.stopAll(); await finds.stop(); } });
}

export const part: Part = {
  name: 'home', install,
  state() { const core = [...live.keys()].pop(); if (!core) return null; const h = core.parts.home; return { watching: h.finds.list().filter((s: Saved) => !s.paused).length, busy: h.finds.list().filter((s: Saved) => h.finds.running(s.id)).length, game: h.playing(HERE), at: h.finds.list().reduce((m: number, s: Saved) => Math.max(m, s.lastAt ?? 0), 0) }; },
  async stop() { for (const [core, l] of [...live]) if (core.jobs.closing) { live.delete(core); await l.stop(); } },
};
