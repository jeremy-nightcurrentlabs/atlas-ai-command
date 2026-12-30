// Telegram and Discord: the assistant can be reached there too, beside Matrix, with a bot the owner made.
//
//   - Off until the owner has saved the key of a bot AND turned it on. Nothing is sent to either service before.
//   - Neither is encrypted from end to end, so nothing private is said there, and the owner's own tools stay out of reach.
//     That is decided where it is for every chat (conversations.ts, home.ts): here it is only made sure that no message
//     from there ever counts as encrypted.
//   - A person is known by the number the service gives them, never by a name. The owner links them with a short code.
//   - Nothing is passed on from one service to the other.
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import { AppProblem, LinkCodes, NO_NET, readKey, writeKey, type AppOpts } from '../channels/apps.ts';
import { TelegramChannel, TELEGRAM_KEY } from '../channels/telegram.ts';
import { DiscordChannel, DISCORD_KEY, inviteLink } from '../channels/discord.ts';
import { log } from '../log.ts';

type Kind = 'telegram' | 'discord';
const KINDS: Kind[] = ['telegram', 'discord'], NAMES = { telegram: 'Telegram', discord: 'Discord' }, SHAPES = { telegram: TELEGRAM_KEY, discord: DISCORD_KEY };
const live = new Map<Core, (TelegramChannel | DiscordChannel)[]>();
/** Tests put stand-ins on this PC here, before the core starts. */
export const standIns: Partial<Record<Kind, string>> & { opts?: Partial<AppOpts> } = {};

async function install(d: PartDeps) {
  const { core } = d, { store, people } = core, root = core.paths.root, chats = core.parts.channels; if (!chats) return;
  const codes = new LinkCodes(), internet = () => core.safety.reach() === 'internet';
  const wanted = (k: Kind) => store.getSetting(`channels.${k}.on`, false) === true;
  const opts = (k: Kind): AppOpts => ({
    dataDir: root, token: () => readKey(root, k), allowed: internet, knows: id => !!people.byHandle(k, id), changed: d.changed,
    code: (from, text) => {
      const id = codes.take(k, from, text), p = id ? people.get(id) : null; if (!p) return null;
      try { people.link(p.id, k, from); } catch { return null; }
      store.logChange('owner', `${p.name} was linked to a ${NAMES[k]} account with a code`, null, null);
      return `Hello ${p.name}. You are linked now, and I know that it is you who writes here. ${NAMES[k]} can read what we say in this chat, so I keep private things out of it. Send .menu to see what I can do.`;
    },
    moved: (from, to) => { try { core.parts.rooms?.set(`${k}:${to}`, core.parts.rooms.get(`${k}:${from}`)); } catch { /* it has no settings of its own */ } },
    ...(standIns[k] ? { base: standIns[k] } : {}), ...standIns.opts,
  });
  const apps = { telegram: new TelegramChannel(opts('telegram')), discord: new DiscordChannel(opts('discord')) };
  live.set(core, KINDS.map(k => apps[k]));
  const joined = { telegram: chats.attach(apps.telegram), discord: chats.attach(apps.discord) };
  core.safety.chatApps = () => KINDS.filter(k => wanted(k) && readKey(root, k)).map(k => NAMES[k]);

  const start = async (k: Kind) => { joined[k].on(); await apps[k].start(joined[k].hear); d.changed(); };
  const stop = async (k: Kind) => { await apps[k].stop(); joined[k].off(); d.changed(); };
  // One change after the other, so that two quick presses never leave two lines open.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const p = turn.then(work); turn = p.catch(() => {}); return p; };

  const view = () => ({
    internet: internet(), people: people.list().filter(p => !p.pc).map(p => ({ id: p.id, name: p.name, owner: p.role === 'owner' })),
    apps: KINDS.map(k => {
      const a = apps[k], s = a.status();
      return { id: k, name: NAMES[k], on: wanted(k), key: !!readKey(root, k), state: s.state, detail: s.detail, rooms: a.known().length, bot: a.bot, seesAll: a.seesAll,
        invite: k === 'discord' ? inviteLink(apps.discord.app) : '', waiting: codes.waiting(k),
        linked: people.list().flatMap(p => p.handles.filter(h => h.kind === k).map(h => ({ userId: p.id, name: p.name, owner: p.role === 'owner', handle: h.handle }))) };
    }),
  });
  const APP = '(telegram|discord)', kindOf = (m: RegExpMatchArray) => m[1] as Kind;
  const said = (e: unknown, k: Kind) => (e instanceof AppProblem ? e.message : `${NAMES[k]} could not be asked just now. Try again in a minute.`);

  Object.assign(d.routes, {
    'GET /api/chat-apps': () => view(),
    [`POST /api/chat-apps/${APP}`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req); const k = kindOf(m), b = await d.readJson(req); if (typeof b?.on !== 'boolean') throw d.fail(400, 'Yes or no is needed.');
      if (b.on && !readKey(root, k)) throw d.fail(400, `Save the token of your ${NAMES[k]} bot first.`);
      if (b.on && !internet()) throw d.fail(403, NO_NET);
      return inTurn(async () => { store.setSetting(`channels.${k}.on`, b.on); await stop(k); if (b.on) await start(k); else codes.drop(k); return view(); });
    },
    /** The key of the bot. It is never sent back. '' takes it away. */
    [`POST /api/chat-apps/${APP}/key`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req); const k = kindOf(m), b = await d.readJson(req); if (typeof b?.key !== 'string' || b.key.length > 400) throw d.fail(400, 'Paste the token of your bot.');
      const key = b.key.trim(); if (key && !SHAPES[k].test(key)) throw d.fail(400, `That does not look like the token of a ${NAMES[k]} bot. Copy all of it once more.`);
      return inTurn(async () => {
        writeKey(root, k, key); store.logChange('owner', `The token of the ${NAMES[k]} bot was ${key ? 'saved' : 'removed'}`, null, null);
        await stop(k); apps[k].bot = ''; if (k === 'discord') apps.discord.app = '';
        if (!key) { store.setSetting(`channels.${k}.on`, false); codes.drop(k); } else if (wanted(k)) await start(k);
        d.changed(); return view();
      });
    },
    [`POST /api/chat-apps/${APP}/test`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req); const k = kindOf(m); if (!internet()) throw d.fail(403, NO_NET);
      let bot: string; try { bot = await apps[k].test(); } catch (e) { throw d.fail(e instanceof AppProblem ? 400 : 502, said(e, k)); }
      return { ...view(), said: `The token works. The bot is called ${bot}.` };
    },
    /** A code for one person. It is shown once, here. link: opens the chat with the bot with the code filled in. */
    [`POST /api/chat-apps/${APP}/code`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req); const k = kindOf(m), b = await d.readJson(req), p = typeof b?.userId === 'string' ? people.get(b.userId) : null; if (!p || p.pc) throw d.fail(400, 'Choose a person from the list.');
      if (apps[k].status().state !== 'on') throw d.fail(409, `Turn ${NAMES[k]} on first, so that Atlas hears the code.`);
      const { code, until } = codes.make(k, p.id), bot = /^@(\w{3,40})$/.exec(apps[k].bot)?.[1];
      return { ...view(), code: { userId: p.id, name: p.name, code, until, link: k === 'telegram' && bot ? `https://t.me/${bot}?start=${code.replace('-', '')}` : '' } };
    },
    [`POST /api/chat-apps/${APP}/unlink`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req); const k = kindOf(m), b = await d.readJson(req); if (typeof b?.handle !== 'string' || !people.byHandle(k, b.handle)) throw d.fail(404, 'That link does not exist any more.');
      people.unlink(k, b.handle); d.changed(); return view();
    },
  });

  for (const k of KINDS) if (wanted(k) && readKey(root, k)) start(k).catch(e => log('channels', `${NAMES[k]} could not start: ` + String((e as Error)?.name)));
}

export const part: Part = {
  name: 'chat-apps',
  install,
  state() { const l = [...live.values()].pop() ?? []; return Object.fromEntries(l.map(a => [a.kind, a.status().state])); },
  async stop() { for (const [core, l] of [...live]) { if (!core.jobs.closing) continue; live.delete(core); await Promise.all(l.map(a => a.stop().catch(() => {}))); } },
};
