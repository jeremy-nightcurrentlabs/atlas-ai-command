// The Telegram channel: Telegram's own Bot API (https://core.telegram.org/bots/api), asked again and again for news
// ("long polling"). There is no webhook, so nothing on this PC is opened to the outside.
// What it shares with Discord, and the rules about safety, are in apps.ts. What to do with a message is decided in conversations.ts.
import { AppProblem, CALLED, ChatApp, NetProblem, NO_NET, oneName, pieces, type AppRoom, type Called } from './apps.ts';
import { escapeHtml } from './html.ts';

export const TELEGRAM = 'https://api.telegram.org';
export const TELEGRAM_KEY = /^\d{5,20}:[A-Za-z0-9_-]{30,80}$/;
const REFUSED = 'Telegram did not accept the token of the bot. Send /token to @BotFather, choose your bot, and paste the new token here.';
const TAKEN = 'Another program uses the same bot. Make a bot that only Atlas uses, or stop the other program. Atlas keeps trying.';
const HOOKED = 'This bot already works for another service. Make a new bot that only Atlas uses.';
const MOST = 4096, MOST_CAPTION = 1024, MOST_PHOTO = 10_000_000, IDLE = 6 * 86_400_000;
/** What a message can carry besides words. None of it is ever fetched. */
const THINGS = ['photo', 'document', 'video', 'voice', 'audio', 'animation', 'video_note', 'sticker', 'contact', 'location', 'venue', 'story', 'paid_media', 'live_photo'];
const num = (v: unknown): v is number => Number.isSafeInteger(v);

/** The few signs of an answer in the form Telegram reads. All else is text, whatever it looks like. A name with an at sign in it calls nobody. */
export function toTelegram(text: string): string {
  const quiet = (s: string) => s.replace(/(^|[^\w@.])@(?=[A-Za-z])/g, '$1@\u2060');
  const words = (s: string) => escapeHtml(quiet(s)).replace(/`([^`\n]+)`|\*\*([^*`\n]+)\*\*/g, (_a, code, bold) => (code === undefined ? `<b>${bold}</b>` : `<code>${code}</code>`)).replace(/^#{1,6} +(.+)$/gm, (_a, t) => `<b>${t.replace(/<\/?b>/g, '')}</b>`);
  return text.split(/(```[^\n]*\n[\s\S]*?```)/g).map(b => { const c = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(b); return c ? `<pre>${escapeHtml(c[1])}</pre>` : words(b); }).join('');
}

export class TelegramChannel extends ChatApp {
  readonly id = 'telegram'; readonly kind = 'telegram'; readonly name = 'Telegram';
  protected readonly typingMs = 4500;             // "typing" is shown for five seconds at most
  /** Does the bot see all that is written in groups? null until Telegram has said so. */
  seesAll: boolean | null = null;
  private me = 0; private user = '';
  private poll: AbortController | null = null;
  private seen = new Set<number>();
  private sentAt = new Map<string, number>();

  // ---------- talking to Telegram

  private async call(method: string, body?: Record<string, unknown> | FormData, x: { timeoutMs?: number; signal?: AbortSignal; once?: boolean; token?: string } = {}): Promise<any> {
    const token = x.token ?? this.o.token(), signal = x.signal ?? this.ac?.signal; if (!TELEGRAM_KEY.test(token)) throw new AppProblem(REFUSED);
    for (let attempt = 0; ; attempt++) {
      if (signal ? signal.aborted : !x.token) throw new Error('The channel is off');
      let r;
      try { r = await this.fetch(`${this.o.base ?? TELEGRAM}/bot${token}/${method}`, { method: 'POST', ...(body instanceof FormData ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }) }, x.timeoutMs ?? 30_000, signal); }
      catch (e) {
        // Telegram cannot tell a message that is sent twice, so it is sent again only when it surely never left.
        if (x.once || attempt >= 2 || !(e instanceof NetProblem && e.never)) throw e;
        await this.wait(500 * (attempt + 1)); continue;
      }
      if (r.ok && r.body?.ok === true) return r.body.result;
      const after = Number(r.body?.parameters?.retry_after);
      if (r.status === 429 && attempt < 6 && !x.once && !(after > 300)) { await this.wait(Math.max(0.2, after || 2) * 1000); continue; }
      // A key that does not exist is answered with 401, one of a wrong shape with 404.
      if (r.status === 401 || (r.status === 404 && method === 'getMe')) throw new AppProblem(REFUSED);
      const e = new NetProblem(this.name, r.status, Number(r.body?.error_code) || 0, typeof r.body?.description === 'string' ? r.body.description.slice(0, 200) : '') as NetProblem & { to?: number; after?: number };
      if (num(r.body?.parameters?.migrate_to_chat_id)) e.to = r.body.parameters.migrate_to_chat_id;
      if (after > 0) e.after = after;
      throw e;
    }
  }
  async test(): Promise<string> {
    const token = this.o.token(); if (!token) throw new AppProblem('Paste the token of your bot first.');
    const me = await this.call('getMe', {}, { token, once: true, timeoutMs: 15_000, signal: AbortSignal.timeout(16_000) }); this.meet(me); return this.bot;
  }
  private meet(me: any) {
    if (!num(me?.id) || me.is_bot !== true || typeof me.username !== 'string') throw new NetProblem(this.name, 0);
    this.me = me.id; this.user = oneName(me.username).toLowerCase(); this.bot = '@' + oneName(me.username); this.seesAll = me.can_read_all_group_messages === true;
  }

  // ---------- listening

  protected hangUp() { this.poll?.abort(); }
  protected async run(ac: AbortController): Promise<void> {
    let failures = 0, clashes = 0, ready = false, first = true;
    while (!ac.signal.aborted) {
      if (!this.o.allowed()) { this.say('problem', NO_NET); await this.wait(this.o.checkMs ?? 3000); continue; }
      const poll = this.poll = new AbortController();
      try {
        if (!ready) {
          const me = await this.call('getMe', {}, { once: true }); this.meet(me); this.iAm(String(me.id), this.bot);
          // Taking the bot away from another service would break that one, so it is left alone.
          const hook = await this.call('getWebhookInfo', {}, { once: true }); if (hook?.url) throw new AppProblem(HOOKED);
          ready = true;
        }
        // After a week without news Telegram begins to count anew, so an old place in the line is not used then.
        const offset = num(this.saved.offset) && Date.now() - (this.saved.at ?? 0) < IDLE ? this.saved.offset : 0;
        const secs = first ? 0 : this.o.pollS ?? 25;
        const got = await this.call('getUpdates', { ...(offset ? { offset } : {}), timeout: secs, limit: 100, allowed_updates: ['message', 'my_chat_member'] }, { once: true, timeoutMs: (secs + 20) * 1000, signal: AbortSignal.any([ac.signal, poll.signal]) });
        if (ac.signal.aborted) break;
        if (!this.o.allowed()) continue;
        if (!Array.isArray(got)) throw new NetProblem(this.name, 0);
        const news = got.filter(u => num(u?.update_id) && u.update_id >= offset && !this.seen.has(u.update_id)).sort((a, b) => a.update_id - b.update_id);
        first = false; failures = clashes = 0;
        if (got.some(u => num(u?.update_id))) {
          // The place is written down before anything is answered: after a crash a message may be missed, but never answered twice.
          const top = Math.max(offset - 1, ...got.map(u => (num(u?.update_id) ? u.update_id : 0))); this.keep({ offset: top + 1, at: Date.now() });
          for (const u of news) {
            if (this.seen.has(u.update_id)) continue;
            this.seen.add(u.update_id); if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value!);
            try { this.take(u); } catch (e) { this.note('a message could not be taken in: ' + String((e as Error).message ?? e)); }
          }
        }
        this.say('on', this.sum(this.seesAll ? '' : 'In groups it sees commands and replies to it.'));
      } catch (e) {
        if (ac.signal.aborted) break;
        if (poll.signal.aborted || !this.o.allowed()) continue;
        if (e instanceof AppProblem) throw e;
        failures++;
        if ((e as NetProblem).status === 409) {
          if (/webhook/i.test((e as NetProblem).words)) throw new AppProblem(HOOKED);
          // Right after a restart Telegram may still wait for the line before this one to end.
          if (++clashes >= 3) this.say('problem', TAKEN);
        } else if (failures >= 2) this.say('problem', 'Telegram cannot be reached right now. Atlas keeps trying.');
        this.note('listening failed, trying again: ' + String((e as Error).message ?? e));
        const after = (e as { after?: number }).after; if (after) await this.wait(Math.min(after, 3600) * 1000); else await this.backOff(failures);
      }
    }
  }

  private take(u: any) {
    if (u.my_chat_member) return this.member(u.my_chat_member);
    const m = u.message, chat = m?.chat, from = m?.from; if (!num(chat?.id) || !num(m.message_id) || !num(m.date)) return;
    if (num(m.migrate_to_chat_id)) return this.move(chat.id, m.migrate_to_chat_id);
    // Only people: no bots, no channels, nobody who writes in the name of a group, and nothing another bot wrote for them.
    if (!num(from?.id) || from.id <= 0 || from.is_bot !== false || m.sender_chat || m.via_bot || m.is_automatic_forward) return;
    const alone = chat.type === 'private'; if (alone ? chat.id !== from.id : !(['group', 'supergroup'].includes(chat.type) && chat.id < 0)) return;
    const topic = m.is_topic_message === true && num(m.message_thread_id) ? m.message_thread_id : 0, about = oneName(m.reply_to_message?.forum_topic_created?.name);
    const room: AppRoom = { id: `${chat.id}${topic ? `/${topic}` : ''}`, name: alone ? oneName(`${from.first_name ?? ''} ${from.last_name ?? ''}`, 'A chat') : oneName(chat.title, 'A group') + (about ? `, ${about}` : ''), shared: !alone, ...(alone ? { who: String(from.id) } : { home: String(chat.id) }) };
    if (topic && !about) room.name = this.all().find(r => r.id === room.id)?.name ?? room.name;

    const raw: string = typeof m.text === 'string' ? m.text : typeof m.caption === 'string' ? m.caption : '', marks: any[] = Array.isArray(m.entities) ? m.entities : Array.isArray(m.caption_entities) ? m.caption_entities : [];
    const back = m.reply_to_message, reply = num(back?.from?.id) && back.from.id === this.me && !back.forum_topic_created;
    const mine = marks.some(e => (e?.type === 'mention' && num(e.offset) && num(e.length) && raw.slice(e.offset, e.offset + e.length).toLowerCase() === '@' + this.user) || (e?.type === 'text_mention' && e.user?.id === this.me));
    let text = raw, called = false; const cmd = /^\/([a-z]{1,32})(?:@(\w{3,40}))?(?=\s|$)/i.exec(raw);
    if (cmd) {
      if (cmd[2] && cmd[2].toLowerCase() !== this.user) return;          // for another bot in this group
      called = !!cmd[2]; const word = cmd[1].toLowerCase(), rest = raw.slice(cmd[0].length).trim();
      // "/start" is what the button in a new chat sends, with the code behind it when it came from the link on the screen.
      if (word === 'start') { if (!alone) return; text = this.o.knows(String(from.id)) || !rest ? '.menu' : rest; } else text = `.${word} ${rest}`.trim();
    } else if (mine) text = this.unname(raw);
    this.heard(room, { id: String(m.message_id), from: String(from.id), text, at: m.date * 1000 + 999 + this.skewMs, mentioned: mine || called || reply, left: THINGS.some(k => m[k]), passedOn: !!(m.forward_origin || m.forward_date) });
  }
  /** "@atlas_home_bot, what is ..." without the name in front. */
  private unname(raw: string) { const at = `@${this.user.replace(/\W/g, '')}\\b`; return raw.replace(new RegExp(`^\\s*${at}(?:[\\s,:;!]|[.-]\\s)*`, 'i'), '').replace(new RegExp(at, 'gi'), 'Atlas'); }

  /** Somebody put the bot into a group, or took it out. In a group of somebody Atlas does not know it does not stay. */
  private member(c: any) {
    const chat = c?.chat, was = c?.old_chat_member?.status, now = c?.new_chat_member?.status; if (!num(chat?.id) || typeof now !== 'string') return;
    if (now === 'left' || now === 'kicked') return this.forget(r => r.id === String(chat.id) || r.home === String(chat.id));
    if (chat.type === 'private' || !['member', 'administrator', 'restricted'].includes(now) || (was !== 'left' && was !== 'kicked')) return;
    if (num(c.from?.id) && this.o.knows(String(c.from.id))) return;
    this.note('left a group that somebody Atlas does not know put it into');
    this.call('leaveChat', { chat_id: chat.id }).catch(e => this.note('a group could not be left: ' + (e as Error).message));
  }
  /** A group that grows gets a new number. What was set for it goes along, and reminders of the old number still arrive. */
  private move(from: number, to: number) {
    const old = this.all().filter(r => r.home === String(from)); if (!old.length || from === to) return;
    const moved = { ...this.saved.moved }; for (const r of old) { const id = r.id.replace(String(from), String(to)); moved[r.id] = id; this.o.moved?.(r.id, id); }
    this.forget(r => r.home === String(from)); for (const r of old) this.remember({ ...r, id: moved[r.id], home: String(to) });
    this.keep({ moved: Object.fromEntries(Object.entries(moved).slice(-100)) });
  }

  // ---------- speaking

  private async send(room: AppRoom, method: string, body: (chat: Record<string, number>) => Record<string, unknown> | FormData, x: { timeoutMs?: number } = {}): Promise<void> {
    // Telegram asks for no more than one message a second in a chat.
    const gap = (this.o.gapMs ?? 1000) - (Date.now() - (this.sentAt.get(room.id) ?? 0)); if (gap > 0) await this.wait(gap);
    if (this.sentAt.size > 500) this.sentAt.clear();
    const at = (id: string) => { const [chat, topic] = id.split('/').map(Number); return { chat_id: chat, ...(topic ? { message_thread_id: topic } : {}) }; };
    this.sentAt.set(room.id, Date.now());
    try { await this.call(method, body(at(room.id)), x); }
    catch (e) {
      const n = e as NetProblem & { to?: number };
      if (n.to) { const id = room.id.replace(/^-?\d+/, String(n.to)); this.move(Number(room.id.split('/')[0]), n.to); await this.call(method, body(at(id)), x); return; }
      // Blocked by the person, or put out of the group.
      if (n.status === 403 || (n.status === 400 && /chat not found/i.test(n.words))) this.forget(r => r.id === room.id);
      throw e;
    }
  }
  protected async sendText(room: AppRoom, text: string, x: { quiet?: boolean; who?: Called }) {
    for (const part of pieces(text, MOST - 300)) {
      const more = { link_preview_options: { is_disabled: true }, ...(x.quiet ? { disable_notification: true } : {}) };
      const html = toTelegram(part).replaceAll(CALLED, () => `<a href="tg://user?id=${x.who?.id}">${escapeHtml(x.who?.name ?? '')}</a>`);
      try { await this.send(room, 'sendMessage', c => ({ ...c, text: html, parse_mode: 'HTML', ...more })); }
      catch (e) {
        if (!(e instanceof NetProblem && e.status === 400 && /parse|entit/i.test(e.words))) throw e;
        await this.send(room, 'sendMessage', c => ({ ...c, text: part.replaceAll(CALLED, () => x.who?.name ?? ''), ...more }));
      }
    }
  }
  protected async sendFile(room: AppRoom, f: { name: string; type: string; data: Buffer }, caption: string, picture: boolean) {
    const photo = picture && f.data.length <= MOST_PHOTO;
    await this.send(room, photo ? 'sendPhoto' : 'sendDocument', c => {
      const form = new FormData(); for (const [k, v] of Object.entries(c)) form.set(k, String(v));
      if (caption) form.set('caption', caption.slice(0, MOST_CAPTION));
      form.set(photo ? 'photo' : 'document', new Blob([new Uint8Array(f.data)], { type: f.type }), f.name); return form;
    }, { timeoutMs: 120_000 });
  }
  protected async sendTyping(room: AppRoom) { const [chat, topic] = room.id.split('/').map(Number); await this.call('sendChatAction', { chat_id: chat, ...(topic ? { message_thread_id: topic } : {}), action: 'typing' }, { once: true, timeoutMs: 8000 }); }
}
