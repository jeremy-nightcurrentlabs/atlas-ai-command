// What Atlas does with a message from a chat network. The same for every channel: who is it,
// may they be answered, is it a command or a question, and every question goes into the same
// queue the screens use.
//
// Nothing that is said is kept: the short conversation memory lives in this process only, is
// never written to disk or to the log, and is forgotten after half an hour of silence.
import fs from 'node:fs';
import type { Core } from '../core.ts';
import type { Job } from '../jobs.ts';
import type { Person } from '../people.ts';
import { ownSignIn, type Brain, type ChatMessage } from '../brains/types.ts';
import type { Incoming, Mention, Reply } from './types.ts';
import { log } from '../log.ts';

/** A channel may also offer a quieter kind of line for status ("you are third in line"). */
export type RoomReply = Reply & { notice?(text: string): Promise<void> };
/** How to speak into one of a channel's rooms when no message has just arrived from it. null: the channel cannot reach that room. */
export type RoomVoice = (room: string) => RoomReply | null;

export type ConversationOpts = {
  queueNoticeMs?: number;      // how long a request waits in line before the person is told where it is
  idleForgetMs?: number;       // a conversation is forgotten after this much silence
  now?: () => number;
};

const MAX_PART = 3500;         // longest single chat message
const MAX_EXCHANGES = 20;
const MAX_TEXT = 12_000;       // longest message a person may send to a brain from chat
const MAX_PENDING = 3;         // requests one person may have under way in one room
const DAY = 86_400_000;

type Exchange = { q: string; a: string };
type Talk = { exchanges: Exchange[]; lastAt: number };
type Pending = { job: Job; reply: RoomReply; talkKey: string; question: string; draw: boolean; quiet: boolean; notice?: NodeJS.Timeout; typing?: NodeJS.Timeout };

const HELP = [
  'Here is what I understand:',
  '',
  'Just write to me and I will answer. In a shared room, mention my name first.',
  '',
  '.help - this list',
  '.status - whether I am open, what is running and where your requests are',
  '.brains - the brains you may use',
  '.brain <name> - choose the brain that answers you in this room',
  '.brain auto - let me choose the best brain for each question',
  '.good or .bad - tell me how my last answer was, so I choose better next time',
  '.ask <question> - the same as writing to me, without my name',
  '.draw <description> - make a picture. .draw better <idea> lets a text brain work the idea out first',
  '.pic - the last picture once more',
  '.stop - stop your request from this room',
  '.new - forget our conversation in this room and start fresh',
].join('\n');
const HELP_OWNER = [
  '',
  'For the owner only:',
  '.pause - stop work now and keep its place',
  '.resume - carry on',
  '.yes or .no - answer when I ask before doing something',
].join('\n');

/** Cuts a long answer into parts, at paragraph breaks where it can. */
export function splitForChat(text: string, max = MAX_PART): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    let cut = head.lastIndexOf('\n\n');
    if (cut < max / 4) cut = head.lastIndexOf('\n');
    if (cut < max / 4) cut = head.lastIndexOf(' ');
    if (cut < max / 4) cut = max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export class Conversations {
  private core: Core;
  private o: Required<ConversationOpts>;
  private startedAt: number;
  private seen = new Set<string>();
  private told = new Map<string, number>();                    // unknown sender -> when they were last told to ask the owner
  private talks = new Map<string, Talk>();                     // room and person -> the short conversation so far (memory only)
  private rooms = new Map<string, { channel: string; reply: RoomReply }>();   // space -> the latest way to answer into that room
  private last = new Map<string, string>();                    // room and person -> their last finished answer, for .good and .bad
  private pictures = new Map<string, Buffer>();                // room -> the last picture made there, for .pic (memory only)
  private voices = new Map<string, RoomVoice>();
  private pending = new Map<string, Pending>();                // job id -> who is waiting for it
  private sweep: NodeJS.Timeout;
  private undo: (() => void)[] = [];

  constructor(core: Core, opts: ConversationOpts = {}) {
    this.core = core;
    this.o = { queueNoticeMs: opts.queueNoticeMs ?? 5000, idleForgetMs: opts.idleForgetMs ?? 30 * 60_000, now: opts.now ?? Date.now };
    this.startedAt = this.o.now();
    const onFinished = (job: Job) => { this.finished(job).catch(() => {}); };
    const onAsk = (id: string) => { this.asked(id).catch(() => {}); };
    core.jobs.on('finished', onFinished);
    core.tools.on('ask', onAsk);
    this.undo.push(() => core.jobs.off('finished', onFinished), () => core.tools.off('ask', onAsk));
    this.sweep = setInterval(() => this.forgetIdle(), 60_000);
    this.sweep.unref();
    // Reminders made from a chat room are delivered back into that room.
    try {
      const off = core.parts.reminders?.onDue?.((due: any) => {
        const r = due?.reminder;
        if (!r || typeof r.space !== 'string' || typeof r.text !== 'string' || !this.mine(r.space)) return;
        const late = due.late ? '\n(This was due while I was closed.)' : '';
        const answer = typeof due.answer === 'string' ? due.answer.trim() : '', other = answer ? null : core.parts.home?.reminded?.(due);
        if (other) { this.speak(r.space, other.text + late, other.mention).catch(() => {}); return; }        // for somebody else, for everyone, or ahead of time
        // A plain reminder is said as it is. A request that was set for a time comes with its answer.
        this.speak(r.space, answer ? `You asked me for this at this time: ${r.text}${late}\n\n${answer}` : `Reminder: ${r.text}${late}`).catch(() => {});
      });
      if (typeof off === 'function') this.undo.push(off);
    } catch { /* reminders are not there: nothing to deliver */ }
  }

  /** A channel says how to speak into one of its rooms without an incoming message (for reminders and pictures after a restart). */
  addChannel(kind: string, voice: RoomVoice) { this.voices.set(kind, voice); }
  removeChannel(kind: string) {
    this.voices.delete(kind);
    for (const [space, r] of this.rooms) if (r.channel === kind) this.rooms.delete(space);
  }

  stop() {
    clearInterval(this.sweep);
    for (const u of this.undo.splice(0)) u();
    for (const p of this.pending.values()) this.settle(p);
    this.pending.clear(); this.pictures.clear(); this.talks.clear(); this.rooms.clear(); this.seen.clear(); this.told.clear();
  }

  // ---------- speaking into a room

  private space(channel: string, room: string) { return (channel + ':' + room).slice(0, 80); }   // jobs keep 80 characters of a space
  private mine(space: string): boolean { return this.rooms.has(space) || this.voices.has(space.split(':', 1)[0]); }
  private replyFor(space: string): RoomReply | null {
    const known = this.rooms.get(space);
    if (known) return known.reply;
    const kind = space.split(':', 1)[0];
    try { return this.voices.get(kind)?.(space.slice(kind.length + 1)) ?? null; } catch { return null; }
  }
  /** Says something in a room ("matrix:!room..."). False when that room cannot be reached. */
  async speak(space: string, text: string, mention?: Mention): Promise<boolean> {
    const reply = typeof space === 'string' ? this.replyFor(space) : null;
    if (!reply || typeof text !== 'string' || !text.trim()) return false;
    await this.say(reply, text.slice(0, 20_000), mention);
    return true;
  }
  /** The people Atlas knows who are in this room, or null when the channel cannot say. */
  present(space: string): Person[] | null {
    const ids = this.replyFor(space)?.members?.() ?? null; if (!ids) return null;
    const kind = space.split(':', 1)[0], all = ids.map(id => this.core.people.byHandle(kind, id)).filter((p): p is Person => !!p);
    return all.filter((p, i) => all.findIndex(x => x.id === p.id) === i);
  }
  private async say(reply: RoomReply, text: string, mention?: Mention) {
    for (const [i, part] of splitForChat(text).entries()) {
      try { await (mention && !i ? reply.say(part, mention) : reply.say(part)); } catch (e) { log('channels', 'a message could not be sent: ' + (e as Error).message.slice(0, 120)); return; }
    }
  }
  /** A status line: quieter where the channel can do that. */
  private async note(reply: RoomReply, text: string) {
    try { await (reply.notice ? reply.notice(text) : reply.say(text)); } catch (e) { log('channels', 'a message could not be sent: ' + (e as Error).message.slice(0, 120)); }
  }

  // ---------- a message arrives

  async handle(msg: Incoming, reply: RoomReply): Promise<void> {
    try { await this.handleInner(msg, reply); }
    catch (e) {
      // Never the words of the message: only that something went wrong.
      log('channels', 'a chat message could not be handled: ' + String((e as Error).message ?? e).slice(0, 160));
      await this.say(reply, 'Something went wrong on my side. Please try again.');
    }
  }

  private async handleInner(msg: Incoming, reply: RoomReply) {
    if (!msg || typeof msg.id !== 'string' || typeof msg.text !== 'string' || typeof msg.from !== 'string' || typeof msg.room !== 'string') return;
    // Repeats, and anything sent before this run started, are ignored: a restart never answers old messages.
    const seenKey = msg.channel + '|' + msg.room + '|' + msg.id;
    if (this.seen.has(seenKey)) return;
    this.seen.add(seenKey);
    if (this.seen.size > 5000) { let n = 0; for (const k of this.seen) { this.seen.delete(k); if (++n >= 1000) break; } }
    if (!(msg.at >= this.startedAt)) return;

    const person = this.core.people.byHandle(msg.channel, msg.from);
    if (!person) {
      // Someone Atlas does not know gets one plain sentence a day in a one-to-one room, and nothing else, ever.
      if (!msg.direct) return;
      const key = msg.channel + '|' + msg.from, now = this.o.now();
      if (now - (this.told.get(key) ?? 0) < DAY) return;
      if (this.told.size > 2000) this.told.clear();
      this.told.set(key, now);
      await this.say(reply, 'I do not know you yet. The owner of this rig has to add your chat name on the People screen first.');
      return;
    }

    const text = msg.text.trim();
    if (!text) return;
    this.core.parts.home?.heard(this.space(msg.channel, msg.room), person, text);
    const cmd = COMMAND.exec(text);
    const known = cmd && (COMMANDS.has(cmd[1].toLowerCase()) || !!this.core.parts.home?.knows(cmd[1].toLowerCase()));
    // In a shared room Atlas keeps quiet unless it is spoken to.
    if (!msg.direct && !msg.mentioned && !known) return;

    const space = this.space(msg.channel, msg.room);
    this.rooms.delete(space);                   // put it at the end: the map keeps the most recently used rooms
    this.rooms.set(space, { channel: msg.channel, reply });
    if (this.rooms.size > 500) this.rooms.delete(this.rooms.keys().next().value!);

    if (cmd && (known || msg.direct)) return this.command(cmd[1].toLowerCase(), (cmd[2] ?? '').trim(), person, space, reply, msg.encrypted === true, msg.direct);
    return this.askOrRemind(text, person, space, reply, msg.encrypted === true, msg.direct);
  }

  /** The owner writes on a screen of this PC. It works like a one-to-one room, and nothing leaves the PC on the way. */
  async here(space: string, text: string, reply: RoomReply): Promise<void> {
    const owner = this.core.people.get('owner')!, cmd = COMMAND.exec(text.trim());
    this.rooms.delete(space); this.rooms.set(space, { channel: space.split(':', 1)[0], reply });
    try { await (cmd ? this.command(cmd[1].toLowerCase(), (cmd[2] ?? '').trim(), owner, space, reply, true, true) : this.askOrRemind(text.trim(), owner, space, reply, true, true)); }
    catch (e) { log('channels', 'a message on the Home screen could not be handled: ' + String((e as Error).message ?? e).slice(0, 160)); await this.say(reply, 'Something went wrong on my side. Please try again.'); }
  }
  /** "Remind me tomorrow at 9 to ..." is set by code, at exactly that time. Everything else is for a brain. */
  private async askOrRemind(text: string, person: Person, space: string, reply: RoomReply, encrypted: boolean, direct: boolean) {
    const set = this.core.parts.home?.plainly(text, { person, space, solo: direct, say: (t: string) => this.say(reply, t) });
    return set ? this.say(reply, set) : this.ask(text, person, space, reply, encrypted);
  }

  // ---------- a question for a brain

  private talkKey(space: string, personId: string) { return space + '|' + personId; }
  private talk(key: string): Talk | undefined {
    const t = this.talks.get(key);
    if (t && this.o.now() - t.lastAt > this.o.idleForgetMs) { this.talks.delete(key); return undefined; }
    return t;
  }
  private forgetIdle() {
    const now = this.o.now();
    for (const [k, t] of this.talks) if (now - t.lastAt > this.o.idleForgetMs) this.talks.delete(k);
  }

  private usable(person: Person, kind: 'text' | 'image'): Brain[] {
    return this.core.brains.list().filter(b => b.caps[kind] && !b.pool && this.core.people.mayUse(person.id, b));
  }
  private choices(): Record<string, string> {
    const c = this.core.store.getSetting<Record<string, string>>('channels.brainChoice', {});
    return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  }
  /** The brain that answers this person in this room: their own choice, else the owner's default. null: Atlas chooses for each question. */
  private brainFor(person: Person, space: string): Brain | null {
    const mine = this.usable(person, 'text');
    const pick = (id: unknown) => mine.find(b => b.row.id === id);
    const chosen = this.choices()[this.talkKey(space, person.id)];
    const auto = () => (this.core.mesh.can(person.id, 'text', true) ? null : mine.find(b => !ownSignIn(b)) ?? null);      // chat may carry tools, which stay here. Nothing on this PC to choose from: the first one they may use
    if (chosen === 'auto') return auto();
    return pick(chosen) ?? pick(this.core.store.getSetting<string>('channels.defaultBrain', '')) ?? auto();
  }

  private mineHere(person: Person, space: string): Pending[] {
    return [...this.pending.values()].filter(p => p.job.userId === person.id && p.job.space === space && !p.job.result);
  }

  private async ask(text: string, person: Person, space: string, reply: RoomReply, encrypted = false) {
    if (text.length > MAX_TEXT) return this.say(reply, 'That message is too long for me. Please send a shorter one.');
    const brain = this.brainFor(person, space);
    if (!brain && !this.usable(person, 'text').length) return this.say(reply, 'There is no brain you may use on this rig yet. Ask the owner.');
    if (this.mineHere(person, space).length >= MAX_PENDING) return this.say(reply, 'I am still working on your earlier requests. Wait for them, or send .stop.');
    const key = this.talkKey(space, person.id);
    const history = this.talk(key)?.exchanges ?? [];
    const now = new Date(this.o.now());
    const messages: ChatMessage[] = [
      { role: 'system', content: `You are Atlas, the assistant of this home rig. It is ${now.toLocaleString('en-GB', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}. You are talking with ${person.name} in a chat. Answer plainly and briefly. This is a chat: use short paragraphs, and simple lists or code blocks only when they help. No headings and no tables.` },
      ...history.flatMap(x => [{ role: 'user' as const, content: x.q }, { role: 'assistant' as const, content: x.a }]),
      { role: 'user', content: text },
    ];
    let job: Job;
    try { job = this.core.jobs.submitText({ userId: person.id, space, brainId: brain?.row.id ?? 'auto', messages,
      // In a room that is not encrypted the chat server could write a message in the owner's name, so the owner's own tools stay out of reach there.
      tools: encrypted || !this.core.people.isOwner(person.id) } as any); }
    catch (e) { return this.say(reply, plain(e)); }
    this.track({ job, reply, talkKey: key, question: text, draw: false, quiet: false });
  }

  private track(p: Pending) {
    this.pending.set(p.job.id, p);
    const typing = () => { p.reply.typing?.(true).catch(() => {}); };
    typing();
    p.typing = setInterval(typing, 20_000);     // chat networks drop the "typing" sign after a while
    p.typing.unref();
    p.notice = setTimeout(() => {
      if (p.job.result || p.job.state !== 'queued') return;
      const line = this.core.governor.snapshot().queue;
      const at = line.findIndex(t => t.id === p.job.id);
      if (at < 0) return;
      const where = `number ${at + 1} of ${line.length} in line`;
      const s = this.core.ownerSwitch.state;
      this.note(p.reply, s === 'open' ? `Your request is waiting its turn: ${where}.` : `The owner has put Atlas on hold for now. Your request is ${where} and will start when the owner opens Atlas again.`);
    }, this.o.queueNoticeMs);
    p.notice.unref();
    if (p.job.result) this.finished(p.job).catch(() => {});     // it ended before we began to watch
  }
  private settle(p: Pending) {
    clearTimeout(p.notice); clearInterval(p.typing);
    p.reply.typing?.(false).catch(() => {});
  }

  private async finished(job: Job) {
    const p = this.pending.get(job.id);
    if (p) { this.pending.delete(job.id); this.settle(p); }
    if (job.refused) {
      const reply = p?.reply ?? (job.kind === 'image' && job.runMs > 0 ? this.replyFor(job.space) : null);
      if (reply && !p?.quiet) await this.say(reply, job.detail + '.');
      return;
    }
    if (job.kind === 'image') {
      // Any picture made for a room goes to that room, also one a brain started with a tool.
      const reply = p?.reply ?? (typeof job.space === 'string' ? this.replyFor(job.space) : null);
      if (!reply || p?.quiet) return;
      if (job.result === 'ok' && job.pictureFile) {
        let png: Buffer;
        try { png = fs.readFileSync(job.pictureFile); } catch { return this.say(reply, 'The picture was made, but I could not read it back to send it.'); }
        this.pictures.delete(job.space); this.pictures.set(job.space, png); if (this.pictures.size > 20) this.pictures.delete(this.pictures.keys().next().value!);
        if (!reply.picture) return this.say(reply, 'Your picture is ready. This chat cannot show pictures, so look on the Atlas screens.');
        try { await reply.picture(png, 'Here is your picture.'); }
        catch (e) { log('channels', 'a picture could not be sent: ' + (e as Error).message.slice(0, 120)); await this.say(reply, 'Your picture is ready, but I could not send it here. Look on the Atlas screens.'); }
        return;
      }
      if (p) await this.say(reply, job.result === 'stopped' ? 'Stopped.' : `The picture could not be made: ${job.detail || 'something went wrong'}.`);
      return;
    }
    if (!p || p.quiet) return;
    if (job.result === 'ok') {
      const answer = job.partial.trim();
      if (!answer) return this.say(p.reply, 'I had no answer for that. Please try again, or put it another way.');
      const t = this.talk(p.talkKey) ?? { exchanges: [], lastAt: 0 };
      t.exchanges.push({ q: p.question, a: answer });
      while (t.exchanges.length > MAX_EXCHANGES) t.exchanges.shift();
      t.lastAt = this.o.now();
      this.talks.set(p.talkKey, t);
      this.last.delete(p.talkKey); this.last.set(p.talkKey, job.id);
      if (this.last.size > 500) this.last.delete(this.last.keys().next().value!);
      return this.say(p.reply, answer);
    }
    if (job.result === 'stopped') return this.say(p.reply, 'Stopped.');
    return this.say(p.reply, `That did not work: ${job.detail || 'something went wrong'}.`);
  }

  // ---------- the owner is asked before a tool is used

  private async asked(id: string) {
    const a = this.core.tools.approvals().find(x => x.id === id);
    if (!a || !this.rooms.has(a.space)) return;
    await this.say(this.rooms.get(a.space)!.reply, `Before I go on, I need the owner to agree to this:\n\n${a.summary}\n\n${a.risk === 'run' || a.detail ? 'This can only be agreed to on the PC itself, where all of it is shown. The owner can answer .no here.' : 'The owner can answer .yes or .no here.'}`);
  }

  // ---------- commands

  private async command(name: string, rest: string, person: Person, space: string, reply: RoomReply, encrypted = false, direct = false) {
    const owner = person.role === 'owner', home = this.core.parts.home;
    const ownerOnly = () => this.say(reply, 'Only the owner can do that.');
    switch (name) {
      case 'help': return this.say(reply, (rest && home?.topic(rest)) || HELP + (home ? '\n\n' + home.help : '') + (owner ? '\n' + HELP_OWNER : ''));
      case 'status': return this.say(reply, this.status(person));
      case 'brains': return this.say(reply, this.brainList(person, space));
      case 'model': if (!rest) return this.say(reply, this.brainList(person, space));
      // falls through
      case 'brain': return this.say(reply, this.chooseBrain(person, space, rest));
      case 'good': case 'bad': {
        const id = this.last.get(this.talkKey(space, person.id));
        try { if (!id) throw 0; this.core.mesh.scores.vote(id, person.id, name === 'good'); } catch { return this.say(reply, 'There is no answer of mine here that you can still vote on.'); }
        return this.note(reply, name === 'good' ? 'Thank you. I will remember that this worked well.' : 'Thank you. I will take that into account when I choose next time.');
      }
      case 'new': this.talks.delete(this.talkKey(space, person.id)); return this.say(reply, 'Done. I have forgotten our conversation in this room. We start fresh.');
      case 'stop': {
        const mine = [...this.core.jobs.live.values()].filter(j => j.userId === person.id && j.space === space && !j.result);
        if (!mine.length) return this.say(reply, home?.stopGame(space, person.id) || 'Nothing of yours is running or waiting from this room.');
        home?.stopWork(space, person.id);
        for (const j of mine) { const p = this.pending.get(j.id); if (p) p.quiet = true; }
        for (const j of mine) await this.core.jobs.stopJob(j.id);
        return this.say(reply, mine.length === 1 ? 'Stopped.' : `Stopped your ${mine.length} requests.`);
      }
      case 'ask': return rest ? this.askOrRemind(rest, person, space, reply, encrypted, direct) : this.say(reply, 'Ask me something, for example: .ask how long do I boil an egg');
      case 'pic': { const png = this.pictures.get(space); if (!png || !reply.picture) return this.say(reply, 'I have no picture here to send again. Make one with .draw and what it should show.'); return reply.picture(png, 'Here it is again.').catch(() => this.say(reply, 'The picture could not be sent.')); }
      case 'draw': {
        if (!rest) return this.say(reply, 'Tell me what to draw, for example: .draw a lighthouse at sunset');
        if (rest.length > 2000) return this.say(reply, 'That description is too long. Please keep it under 2,000 letters.');
        const brain = this.usable(person, 'image')[0];
        if (!brain) return this.say(reply, 'There is no picture brain you may use on this rig.');
        if (this.mineHere(person, space).length >= MAX_PENDING) return this.say(reply, 'I am still working on your earlier requests. Wait for them, or send .stop.');
        let idea = rest.replace(/^exact /i, '');
        const better = /^better /i.test(rest) && home;
        if (better) { idea = rest.slice(7).trim(); await this.note(reply, 'I am working out the picture first.'); const first = idea;
          try { idea = await home.picture(first, { person, space, solo: direct, say: (t: string) => this.say(reply, t) }); } catch (e) { if ((e as any)?.status === 409) return this.say(reply, plain(e)); idea = first; }
          if (this.mineHere(person, space).length >= MAX_PENDING) return this.say(reply, 'I am still working on your earlier requests. Wait for them, or send .stop.'); }
        let job: Job;
        try { job = this.core.jobs.submitImage({ userId: person.id, space, brainId: brain.row.id, prompt: idea }); }
        catch (e) { return this.say(reply, plain(e)); }
        await this.note(reply, 'I am drawing that. The picture will arrive here when it is ready.');
        this.track({ job, reply, talkKey: this.talkKey(space, person.id), question: '', draw: true, quiet: false });
        return;
      }
      case 'pause':
        if (!owner) return ownerOnly();
        await this.core.ownerSwitch.pause();
        return this.say(reply, 'Paused. Work that was running keeps its place, and nothing new starts until you send .resume.');
      case 'resume':
        if (!owner) return ownerOnly();
        await this.core.ownerSwitch.resume();
        return this.say(reply, 'Atlas is open again. Paused work carries on first.');
      case 'yes': case 'no': {
        // Only the owner's answer counts. Anyone else's is not even looked at.
        if (!owner) return ownerOnly();
        const oldest = this.core.tools.approvals().filter(a => a.space === space).sort((a, b) => a.askedAt - b.askedAt)[0];
        // A yes by chat counts only when the message arrived encrypted, and never for running a command: that is agreed to on the PC itself.
        // What is too long for one sentence is shown in full only on the PC, so it can only be agreed to there.
        if (oldest && name === 'yes' && oldest.detail) return this.say(reply, 'That one has more to read than fits here. It can only be agreed to on the PC itself, on the Atlas screen. You can answer .no here.');
        if (oldest && name === 'yes' && oldest.risk === 'run') return this.say(reply, 'Running a command can only be agreed to on the PC itself, on the Atlas screen. You can answer .no here.');
        if (oldest && name === 'yes' && !encrypted) return this.say(reply, 'I can only take a yes in an encrypted room, so nobody else can answer for you. Agree on the Atlas screen, or answer .no here.');
        if (!oldest || !this.core.tools.answer(oldest.id, name === 'yes')) return this.say(reply, 'Nothing is waiting for your answer in this room.');
        return this.note(reply, name === 'yes' ? 'Agreed. I will go on.' : 'Understood. I will not do that.');
      }
      default: {
        if (!home?.knows(name)) return this.say(reply, 'I do not know that command. Send .help for the list.');
        const said = await home.command(name, rest, { person, space, solo: direct, encrypted, say: (t: string) => this.say(reply, t) });
        return said ? this.say(reply, said) : undefined;
      }
    }
  }

  private status(person: Person): string {
    const s = this.core.ownerSwitch.state;
    const lines = [s === 'open' ? 'Atlas is open and taking requests.' : s === 'paused' ? 'Atlas is paused by the owner. Requests wait until it is opened again.'
      : s === 'draining' ? 'Atlas is finishing what is running, then it will hold for the owner.' : 'Atlas is on hold for the owner. Requests wait until it is opened again.'];
    const running = this.core.jobs.runningJobs();
    const answers = running.filter(j => j.kind === 'text').length, videos = running.filter(j => j.kind === 'video').length, pictures = running.length - answers - videos;
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    lines.push(running.length ? `Running now: ${[answers ? count(answers, 'answer', 'answers') : '', pictures ? count(pictures, 'picture', 'pictures') : '', videos ? count(videos, 'video', 'videos') : ''].filter(Boolean).join(' and ')}.` : 'Nothing is running right now.');
    const line = this.core.governor.snapshot().queue;
    const paused = this.core.jobs.pausedJobs().length;
    lines.push(line.length ? `${count(line.length, 'request is', 'requests are')} waiting in line.` : 'Nobody is waiting in line.');
    if (paused) lines.push(`${count(paused, 'request is', 'requests are')} paused and will carry on first.`);
    const mine = [...this.core.jobs.live.values()].filter(j => j.userId === person.id && !j.result);
    if (!mine.length) lines.push('You have nothing running or waiting.');
    for (const j of mine) {
      const what = j.kind === 'image' ? 'Your picture' : j.kind === 'video' ? 'Your video' : 'Your request';
      const at = line.findIndex(t => t.id === j.id);
      lines.push(j.state === 'running' ? `${what} is being worked on now.` : j.state === 'paused' ? `${what} is paused and keeps its place.` : at >= 0 ? `${what} is number ${at + 1} in line.` : `${what} is about to start.`);
    }
    return lines.join('\n');
  }

  private brainList(person: Person, space: string): string {
    const text = this.usable(person, 'text'), pics = this.usable(person, 'image');
    if (!text.length && !pics.length) return 'There is no brain you may use on this rig yet. Ask the owner.';
    const current = this.brainFor(person, space)?.row.id;
    const lines = ['Brains you may use:'];
    if (text.length) lines.push(`Automatic: I choose the best one for each question${current ? '' : ' (answering you here)'}`);
    text.forEach((b, i) => lines.push(`${i + 1}. ${b.row.name}${b.row.id === current ? ' (answering you here)' : ''}`));
    if (text.length > 1) lines.push('', 'Choose one with .brain and its name or number, or .brain auto.');
    if (pics.length) lines.push('', `Pictures (.draw) are made by ${pics[0].row.name}.`);
    return lines.join('\n');
  }

  private chooseBrain(person: Person, space: string, want: string): string {
    const mine = this.usable(person, 'text');
    if (!want) { const b = this.brainFor(person, space); return !b && mine.length ? 'I choose the best brain for each question in this room. Send .brains to see them.' : b ? `${b.row.name} is answering you in this room. Send .brains to see the others.` : 'There is no brain you may use on this rig yet. Ask the owner.'; }
    if (want.length > 100) return 'That is not the name of a brain you may use. Send .brains for the list.';
    const w = want.toLowerCase();
    const n = /^\d{1,3}$/.test(want) ? mine[Number(want) - 1] : undefined;
    const exact = mine.filter(b => b.row.name.toLowerCase() === w);
    const part = mine.filter(b => b.row.name.toLowerCase().includes(w));
    const auto = /^auto(matic)?$/.test(w) && mine.length > 0 && !exact.length;
    const b = n ?? (exact.length === 1 ? exact[0] : part.length === 1 ? part[0] : undefined);
    if (!b && !auto) return part.length > 1 ? `More than one brain matches that: ${part.map(x => x.row.name).join(', ')}. Give more of the name.` : 'That is not the name of a brain you may use. Send .brains for the list.';
    const all = { ...this.choices() };
    const key = this.talkKey(space, person.id);
    delete all[key];
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 499))) delete all[k];     // the oldest choices go first
    all[key] = b && !auto ? b.row.id : 'auto';
    this.core.store.setSetting('channels.brainChoice', all, person.id);
    return auto || !b ? 'From now on I choose the best brain for each question in this room.' : `${b.row.name} will answer you in this room from now on.`;
  }
}

const COMMAND = /^\.([a-z]{1,12})(?:\s+([\s\S]*))?$/i;
const COMMANDS = new Set(['help', 'status', 'brains', 'brain', 'draw', 'stop', 'new', 'pause', 'resume', 'yes', 'no', 'good', 'bad', 'ask', 'pic', 'model']);

/** The plain sentence inside an error from the core (not allowed, daily limit, owner not taking requests). */
function plain(e: unknown): string {
  const m = String((e as Error)?.message ?? '').trim();
  return m ? (/[.!?]$/.test(m) ? m : m + '.') : 'That could not be started.';
}
