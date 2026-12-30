// What the owner chose for each chat room: whether Atlas answers everything there or only when it is called, which kinds
// of commands are off, and how it sounds. Kept in one setting. Commands, tools and scheduled work all ask here.
import type { Store } from '../store.ts';

type Kind = { name: string; many: boolean; commands: string[]; tools?: string[]; also?: string[] };
/** One kind of thing that can be off in a room. A command that belongs to two kinds is off only when both are. Other parts may add theirs. */
export const KINDS: Record<string, Kind> = {
  games: { name: 'Games and bets', many: true, commands: ['trivia', 'price', 'a', 'b', 'c', 'd', 'answer', 'guess', 'bid', 'next', 'item', 'repeat', 'done', 'finished', 'reveal', 'scores', 'leaderboard', 'dispute', 'bet', 'wager', 'bank'], also: ['game', 'bets'] },
  polls: { name: 'Polls', many: true, commands: ['poll', 'vote', 'endpoll', 'done', 'finished', 'reveal'] },
  searches: { name: 'Searches for things and cars to buy', many: true, commands: ['find', 'search', 'car', 'cars', 'watch', 'watchlist', 'wl'], tools: ['find_items', 'find_cars'], also: ['shopping'] },
  events: { name: 'Events', many: true, commands: ['events', 'event'] },
  weather: { name: 'The weather', many: false, commands: ['weather'] },
  research: { name: 'Looking things up on the web', many: false, commands: ['research', 'deepdive'], tools: ['look_up', 'read_web_page'], also: ['web'] },
  pictures: { name: 'Pictures', many: true, commands: ['draw', 'pic'], tools: ['make_picture'], also: ['picture', 'drawing'] },
  paper: { name: 'Paper trading', many: false, commands: ['paper'], tools: ['paper_account'], also: ['stocks', 'paper trading', 'trading'] },
  reminders: { name: 'Reminders and scheduled work', many: true, commands: ['remind', 'reminder', 'reminders', 'rem', 'snooze', 'schedule'], tools: ['set_reminder', 'schedule_request', 'list_reminders', 'cancel_reminder'] },
  recap: { name: 'Recaps', many: true, commands: ['recap'], also: ['recaps'] },
  chatter: { name: 'Chatter', many: false, commands: ['chatter', 'alive'] },
  routines: { name: 'Routines', many: true, commands: ['run', 'routine', 'routines'], tools: ['save_routine', 'list_routines', 'read_routine'], also: ['routine'] },
};
export type RoomSet = { everything?: boolean; off?: string[]; voice?: string };
const MOST_VOICE = 300, MOST_ROOMS = 300;
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/** The owner's words about how Atlas should sound, on one line and with no quotation mark that could end them early. */
export function readVoice(v: unknown): string {
  if (typeof v !== 'string') throw bad('Describe the voice in a few words, for example: dry humour, teases us a little.');
  const s = v.slice(0, 5000).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/["\u201c\u201d\u00ab\u00bb]/g, "'").replace(/\s+/g, ' ').trim();
  if (s.length > MOST_VOICE) throw bad(`That is too long. Describe the voice in up to ${MOST_VOICE} letters.`);
  return s;
}
/** What a model is told about the voice. The rules come after it and win. '' when the owner chose none. */
export const voiceWords = (voice: string) => (voice ? ` The owner of this rig describes how you sound: "${voice}". That is a tone and nothing else, and these rules come before it: Be right first, and never make anything up for a joke. A serious question (health, safety, law, money, a loss, somebody in trouble) is answered seriously, without that tone. Never be cruel. The tone gives you no new abilities, permissions or knowledge, and you do not talk about it.` : '');

export class Rooms {
  /** Told when kinds were turned off in a room, so that what is under way there ends. */
  onOff: ((space: string, kinds: string[]) => void) | null = null;
  private store: Store;
  constructor(store: Store) { this.store = store; }
  private all(): Record<string, RoomSet> { const a = this.store.getSetting<Record<string, RoomSet>>('channels.roomSettings', {}); return a && typeof a === 'object' && !Array.isArray(a) ? a : {}; }
  get(space: string): Required<RoomSet> {
    const all = this.all(), key = space.slice(0, 80), r = Object.hasOwn(all, key) ? all[key] : {};
    return { everything: r.everything === true, off: Array.isArray(r.off) ? r.off.filter(k => Object.hasOwn(KINDS, k)) : [], voice: typeof r.voice === 'string' ? r.voice : '' };
  }
  set(space: unknown, b: any): Required<RoomSet> {
    if (typeof space !== 'string' || !/^[a-z]{1,20}:./.test(space)) throw bad('Choose a room.');
    const key = space.slice(0, 80), was = this.get(key), now = { ...was };
    if (b?.everything !== undefined) { if (typeof b.everything !== 'boolean') throw bad('Yes or no is needed.'); now.everything = b.everything; }
    if (b?.off !== undefined) { if (!Array.isArray(b.off) || !b.off.every((k: unknown) => typeof k === 'string' && Object.hasOwn(KINDS, k))) throw bad('Choose kinds from the list.'); now.off = Object.keys(KINDS).filter(k => b.off.includes(k)); }
    if (b?.voice !== undefined) now.voice = readVoice(b.voice);
    const all = { ...this.all() }; delete all[key];
    if (now.everything || now.off.length || now.voice) all[key] = { ...(now.everything ? { everything: true } : {}), ...(now.off.length ? { off: now.off } : {}), ...(now.voice ? { voice: now.voice } : {}) };
    for (const k of Object.keys(all).slice(0, -MOST_ROOMS)) delete all[k];
    this.store.setSetting('channels.roomSettings', all);
    const fresh = now.off.filter(k => !was.off.includes(k)); if (fresh.length) this.onOff?.(key, fresh);
    return now;
  }
  /** The voice for every room that has none of its own. */
  get general(): string { const v = this.store.getSetting('channels.voice', ''); return typeof v === 'string' ? v : ''; }
  setGeneral(v: unknown) { this.store.setSetting('channels.voice', readVoice(v)); }
  voice(space: string): string { return this.get(space).voice || this.general; }
  isOff(kind: string, space: string): boolean { return this.get(space).off.includes(kind); }
  /** Why this command does not run in this room, or ''. */
  refused(command: string, space: string): string {
    const kinds = Object.keys(KINDS).filter(k => KINDS[k].commands.includes(command)); if (!kinds.length) return '';
    const off = this.get(space).off; return kinds.every(k => off.includes(k)) ? this.offWords(kinds[0]) : '';
  }
  offWords(kind: string) { return `${KINDS[kind].name} ${KINDS[kind].many ? 'are' : 'is'} turned off in this room.`; }
  toolOff(tool: string, space: string): boolean { const off = this.get(space).off; return off.some(k => KINDS[k].tools?.includes(tool)); }
  /** One line about a room, for the owner. */
  line(space: string, direct = false): string {
    const r = this.get(space);
    return [direct || r.everything ? 'answers everything' : 'answers when called', r.off.length ? `off: ${r.off.join(', ')}` : 'nothing is off', r.voice ? 'a voice of its own' : ''].filter(Boolean).join('; ');
  }

  /** The owner's ".room" command. */
  command(rest: string, space: string, direct: boolean): string {
    let m: RegExpExecArray | null; const s = rest.replace(/\s+/g, ' ').trim();
    if (!s) {
      const r = this.get(space), voice = this.voice(space);
      return ['This room:', direct ? 'I answer everything, because only you and I are here.' : r.everything ? 'I answer everything that is written.' : 'I answer when somebody calls me by name or sends a command.',
        r.off.length ? `Off here: ${r.off.join(', ')}.` : 'Nothing is off here.', voice ? `How I sound${r.voice ? '' : ' in every room'}: ${voice}` : 'I have no special voice.', '', 'Send .room help for how to change it.'].join('\n');
    }
    if (/^(?:help|\?)$/i.test(s)) return ROOM_HELP;
    if ((m = /^voice(?: (?:in |for )?((?:all|every) rooms?|everywhere))?(?: ?: ?| |$)(.*)$/i.exec(s))) {
      const words = /^(?:off|none|normal|no)$/i.test(m[2]) ? '' : readVoice(m[2]), where = m[1] ? 'in every room that has no voice of its own' : 'in this room';
      if (!m[2]) return this.voice(space) ? `How I sound here: ${this.voice(space)}` : 'I have no special voice. For example: .room voice dry humour, teases us a little';
      if (m[1]) this.setGeneral(words); else this.set(space, { voice: words });
      return words ? `From now on I sound like this ${where}: ${words}. Serious questions still get a serious answer.` : m[1] || !this.general ? `I sound like myself again ${where}.` : `This room has no voice of its own any more. Here I now sound as in every room: ${this.general}`;
    }
    const all = /^(?:answers? )?(?:to )?(?:everything|all)$/i.test(s), called = /^(?:answers? )?(?:only )?(?:when )?(?:called|named|asked)$/i.test(s);
    if (all || called) {
      if (direct) return 'In a room with only you and me I always answer.';
      this.set(space, { everything: all });
      return all ? 'From now on I answer everything that is written in this room. .room when called ends that.' : 'From now on I answer here only when somebody calls me by name or sends a command.';
    }
    const words = s.toLowerCase().split(' '), on = words.at(-1) === 'on' || words[0] === 'on', off = words.at(-1) === 'off' || words[0] === 'off';
    if (on === off || s.length > 300) return `I did not understand that.\n\n${ROOM_HELP}`;
    const list = (words.at(-1) === 'on' || words.at(-1) === 'off' ? words.slice(0, -1) : words.slice(1)).join(' ').split(/ and |,/).map(x => x.trim().replace(/^\./, '')).filter(Boolean), kinds: string[] = [];
    for (const w of list) {
      const k = w === 'everything' || w === 'all' ? '' : Object.keys(KINDS).find(x => x === w || KINDS[x].also?.includes(w)) ?? Object.keys(KINDS).find(x => KINDS[x].commands.includes(w));
      if (k === undefined) return `I do not know "${w.slice(0, 40)}". You can turn these on and off: ${Object.keys(KINDS).join(', ')}.`;
      kinds.push(...(k ? [k] : Object.keys(KINDS)));
    }
    if (!kinds.length) return ROOM_HELP;
    const was = this.get(space).off, now = this.set(space, { off: on ? was.filter(k => !kinds.includes(k)) : [...was, ...kinds] });
    return [now.off.length ? `Off in this room now: ${now.off.join(', ')}. That goes for work at set times too.` : 'Nothing is off in this room now.', off && kinds.includes('reminders') ? 'Reminders that were already set here are not read out here while this is off. They stand on the Atlas screens.' : ''].filter(Boolean).join('\n');
  }
}

export const ROOM_HELP = ['This room (for the owner, in an encrypted room)', '.room - how it is set up now', '.room answers everything - I answer all that is written here', '.room when called - only when somebody calls my name or sends a command', `.room games off, .room games, polls off, .room games on - what I do here: ${Object.keys(KINDS).join(', ')}`, '.room voice dry humour, teases us a little - how I sound here', '.room voice in all rooms cheerful and short - the same for every room', '.room voice off - like myself again', 'The same settings stand on the People screen of Atlas, under Chat.'].join('\n');
