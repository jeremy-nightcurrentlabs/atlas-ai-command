// Menus and help in chat. Written by hand and put together by code: a line is shown only when what it tells works here and now.
import { ROOM_HELP } from './rooms.ts';

/** Help for the commands of the chat itself. The Home part has its own (parts/home.ts). */
export const CHAT_TOPICS: Record<string, string> = {
  ask: ['Asking me something', 'In a room with only you and me, just write. In a shared room, call my name first, or send .ask how long do I boil an egg', 'When the owner has set up web search, I look things up when that is needed, and say which pages I read and when.', '.new - forget our conversation here', '.stop - stop what I am doing for you here'].join('\n'),
  draw: ['Pictures', '.draw a lighthouse at sunset - makes a picture', '.draw better a cozy cabin - a text brain works the idea out first', '.draw exact ... - your words just as they are', '.pic - the last picture once more'].join('\n'),
  file: ['An answer as a file', '.file - my last answer to you here, as a file', '.file shopping list - the part or the answer about that', '.file shopping list.csv - as .md, .txt, .html, .csv or .json', 'You can also just write: make that a file', 'I only remember our last answers for half an hour, and never after a restart.'].join('\n'),
  brain: ['Which brain answers you', '.brains - the ones you may use', '.brain 2, or .brain and a name - choose one for you in this room', '.brain auto - I choose for each question', '.good and .bad - how my last answer was'].join('\n'),
  room: ROOM_HELP,
  menu: ['.menu - what I can do in this room, in short', '.help - every command that works here', '.help remind, or remind help - more about one thing'].join('\n'),
  status: '.status - whether I am open, what is running, and where your requests are',
};
export const CHAT_TOPIC: Record<string, string> = { ask: 'ask', new: 'ask', stop: 'ask', web: 'ask', draw: 'draw', pic: 'draw', picture: 'draw', pictures: 'draw', file: 'file', files: 'file', brain: 'brain', brains: 'brain', model: 'brain', good: 'brain', bad: 'brain', room: 'room', rooms: 'room', voice: 'room', menu: 'menu', commands: 'menu', help: 'menu', status: 'status' };

const NAME = /^(?:(?:hey|hi|hello|ok|okay)[, ]+)?@?atlas\b[,:!.]?\s*/i;
/** The words without "Atlas," in front. */
export const unnamed = (text: string) => { const t = text.replace(NAME, ''); return t || text; };
export const isMenuAsk = (text: string) => text.length < 80 && /^(?:please )?(?:(?:so )?what (?:all |else )?(?:can|could) (?:you|u) (?:all )?do(?: (?:here|for me|for us|in this room))?|what do you do|(?:show me |show )?(?:the |your )?(?:menu|help|commands)|help me)\s*[?!.]*$/i.test(text.trim());
/** "price help", "help with reminders": the word it is about, or null. */
export const helpAsk = (text: string): string | null => { if (text.length > 60) return null; const m = /^\.?([a-z][a-z ]{0,30}?) help[?!.]*$/i.exec(text.trim()) ?? /^help (?:with |on |about )?\.?([a-z][a-z ]{0,30})[?!.]*$/i.exec(text.trim()); return m ? m[1].toLowerCase() : null; };

/** How many letters apart two short words are. Two neighbours that changed places count as one. */
function apart(a: string, b: string): number {
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1; row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
    }
    two = one; one = row;
  }
  return one[b.length];
}
/** The real command this was most likely meant to be, or ''. */
export function nearest(name: string, real: Iterable<string>): string {
  const n = name.toLowerCase().slice(0, 20); let best = '', least = Infinity;
  for (const r of real) {
    if (r.length < 3) continue;
    const d = apart(n, r), most = Math.min(n.length, r.length) <= 4 ? 1 : 2, starts = n.length >= 3 && (r.startsWith(n) || n.startsWith(r) && r.length >= 4);
    const score = d <= most ? d : starts ? 2.5 : Infinity; if (score < least) { least = score; best = r; }
  }
  return best;
}

/** The menu: one line for each group, and in it the commands that work here. */
export const MENU: { title: string; items: [command: string, words: string][] }[] = [
  { title: 'Pictures', items: [['draw', '.draw a lighthouse at sunset']] },
  { title: 'Reminders', items: [['remind', '.remind me friday 3pm call the vet'], ['reminders', '.reminders'], ['schedule', '.schedule']] },
  { title: 'Today', items: [['weather', '.weather Austin tomorrow'], ['calendar', '.calendar'], ['packages', '.packages'], ['brief', '.brief'], ['eye', '.eye'], ['check', '.check']] },
  { title: 'Routines', items: [['run', '.run weekly shop'], ['routines', '.routines']] },
  { title: 'Look it up', items: [['research', '.research which robot vacuum is best'], ['events', '.events in Austin this weekend']] },
  { title: 'Shopping', items: [['find', '.find standing desk under 300'], ['car', '.car'], ['watch', '.watch']] },
  { title: 'Games', items: [['trivia', '.trivia'], ['price', '.price'], ['bet', '.bet'], ['scores', '.scores']] },
  { title: 'Together', items: [['poll', '.poll pizza or tacos'], ['recap', '.recap'], ['chatter', '.chatter now']] },
  { title: 'Paper trading', items: [['paper', '.paper']] },
  { title: 'Files and brains', items: [['file', '.file (my last answer as a file)'], ['brains', '.brains']] },
];
export function menu(works: (command: string) => boolean, o: { direct: boolean; web: boolean; everything: boolean }): string {
  const l = ['What I can do here:', '', `Ask me anything: ${o.direct || o.everything ? 'just write' : 'start with my name, or send .ask and your question'}.${o.web ? ' I look things up on the web when that is needed.' : ''}`];
  for (const g of MENU) { const it = g.items.filter(([c]) => works(c)).map(([, w]) => w); if (it.length) l.push(`${g.title}: ${it.join(', ')}`); }
  return [...l, '', 'Send .help and a word for more, for example .help file. Send .help alone for the whole list.'].join('\n');
}
/** A list of help lines, without the ones about commands that do not work here. The last kind of line, ".help a, b or c", keeps only its working names. */
export function onlyWorking(text: string, works: (command: string) => boolean): string {
  return text.split('\n').flatMap(line => {
    const list = /^\.help ([a-z]+(?:(?:, | or )[a-z]+)*) - (.*)$/.exec(line);
    if (list) { const w = list[1].split(/, | or /).filter(works); return w.length ? [`.help ${w.length > 1 ? `${w.slice(0, -1).join(', ')} or ${w.at(-1)}` : w[0]} - ${list[2]}`] : []; }
    // Several commands on one line, each with its own words: ".recap - ..., .chatter - ...".
    const parts = (line.match(/ - /g)?.length ?? 0) > 1 ? line.split(/, (?=\.[a-z]+ - )/) : [line];
    const kept = parts.filter(p => { const c = /(?:^|\s)\.([a-z]+)/i.exec(p)?.[1] ?? /^(remind|remember) /.exec(p)?.[1] ?? ''; return !c || works(c.toLowerCase()); });
    // An example inside the example: a command to do at a set time that does not work here.
    return kept.length ? [kept.join(', ').replace(/^(\.schedule [^.]*)\.([a-z]+)[^-]*(?= - )/, (all, when, c) => (works(c) ? all : `${when}what should I cook?`))] : [];
  }).join('\n');
}
