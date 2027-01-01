// Plain lists for the household: the owner's tab on Home, the command .list, a few plain sentences, and two tools for brains.
// The rules about what is kept are in home/lists.ts.
//
// As with reminders, a person's brain only ever sees and changes that person's own, and where others read along only what was
// put there from that same place counts.
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import type { ToolCtx } from '../tools/types.ts';
import type { Asker } from './home.ts';
import { KINDS } from '../channels/rooms.ts';
import { MENU } from '../channels/help.ts';
import { HomeError } from '../home/search.ts';
import { Lists, readPut, readSee, type Item, type List, type Near } from '../home/lists.ts';

const live = new Map<Core, { changes: number }>();
// The owner can turn them off in a room, and they have a line in the menu.
KINDS.lists ??= { name: 'Lists', many: true, commands: ['list', 'lists'], tools: ['read_lists', 'change_list'], also: ['list'] };
if (!MENU.some(g => g.title === 'Lists')) MENU.splice(2, 0, { title: 'Lists', items: [['list', '.list shopping add milk']] });

const HELP = ['Your lists', '.list - all of them', '.list shopping - one of them', '.list shopping add milk', '.list shopping done 2 - tick number 2 off. .list shopping undone 2 takes the tick away', '.list shopping remove 2 - take number 2 off the list', '.list shopping clear - take off what is ticked', '.list new garden - one more list', 'You can also just write: put milk on the shopping list. Or: what is on my shopping list?'].join('\n');
const status = (e: unknown) => Number((e as any)?.status) || 0;
const cut = (s: unknown, n = 200) => String(s).replace(/\s+/g, ' ').slice(0, n);

function install(d: PartDeps) {
  const { core } = d, home = core.parts.home, mark = { changes: 0 }; live.set(core, mark);
  const lists = new Lists({ store: core.store, now: () => core.parts.reminders.now(), changed: () => { mark.changes++; d.changed(); } });
  /** With only some of them shown, a list nobody filled from here is not named, unless everybody has it. */
  const shownHere = (userId: string, near: Near): List[] => lists.of(userId, near).filter(l => near === null || !l.own || l.items.length);
  const more = (userId: string, near: Near) => (near !== null && lists.of(userId).some(l => l.items.some(x => x.space !== near)) ? 'There is more, put there somewhere else. I do not tell that in this room.' : '');

  // ---------- commands and plain words

  const nearOf = (a: Asker): Near => (a.solo && a.encrypted !== false ? null : a.space.slice(0, 80));
  const sorted = (l: List): Item[] => [...l.items.filter(x => !x.done), ...l.items.filter(x => x.done)];
  // A number means the list this person saw last in this place, even when something was ticked since.
  const seen = new Map<string, string[]>();
  const say = (l: List, a: Asker): string => {
    const items = sorted(l).slice(0, 60); if (seen.size > 500) seen.clear(); seen.set(`${a.space}|${a.person.id}|${l.id}`, items.map(x => x.id));
    return items.length ? [`${l.name}:`, ...items.map((x, i) => `${i + 1}. ${x.text}${x.done ? ' (done)' : ''}`), ...(l.items.length > items.length ? [`and ${l.items.length - items.length} more.`] : [])].join('\n') : `${l.name}: nothing on it.`;
  };
  const show = (name: string, a: Asker): string => {
    const near = nearOf(a), one = name ? lists.named(a.person.id, name, near) : null;
    return [...(one ? [one] : shownHere(a.person.id, near)).map(l => say(l, a)), more(a.person.id, near)].filter(Boolean).join('\n\n');
  };
  const put = (l: List, texts: string[], a: Asker): string => {
    const { added, had } = lists.add(a.person.id, l.id, texts, a.space, nearOf(a));
    return [added.length ? `On your ${l.name}: ${added.join(', ')}` : '', had.length ? `On it already: ${had.join(', ')}` : ''].filter(Boolean).join('\n');
  };
  /** "milk, eggs, bread" is three things to buy. To do, "call Sam, the plumber" is one. */
  const split = (l: List, text: string) => (/shop|grocer/i.test(l.name) && !/\d,\d/.test(text) ? text.split(/\s*,\s*(?:and )?/).filter(Boolean) : [text]);
  /** The name of a list at the start of these words, the longest that fits, and what follows it. */
  const first = (rest: string, a: Asker): [List, string] | null => {
    const w = rest.split(/\s+/); for (let n = Math.min(8, w.length); n > 0; n--) { const l = lists.named(a.person.id, w.slice(0, n).join(' '), nearOf(a)); if (l) return [l, w.slice(n).join(' ')]; } return null;
  };
  const run = (_name: string, rest: string, a: Asker): string => {
    if (!rest || /^(?:show|all)$/i.test(rest)) return show('', a);
    const anew = /^new ([\s\S]+)$/i.exec(rest); if (anew) return `There is a new list now: ${lists.make(a.person.id, anew[1]).name}`;
    const f = first(rest, a); if (!f) return `I know no list with that name. You have: ${shownHere(a.person.id, nearOf(a)).map(l => l.name).join(', ') || 'none'}. Send .list new and a name to make one.`;
    const [l, what] = f; if (!what) return show(l.name, a);
    const m = /^(add|done|tick|undone|untick|remove|delete|clear)\b\s*([\s\S]*)$/i.exec(what); if (!m) return HELP;
    const word = m[1].toLowerCase(), said = m[2].trim();
    if (word === 'clear') { const { count } = lists.clear(a.person.id, l.id, nearOf(a)); return count ? `Taken off ${l.name}: ${count}.` : 'Nothing on it is ticked.'; }
    if (!said) return HELP;
    if (word === 'add') return put(l, split(l, said), a);
    const ids = seen.get(`${a.space}|${a.person.id}|${l.id}`) ?? sorted(l).map(x => x.id), no = /^#?(\d{1,3})$/.exec(said);
    const x = no ? l.items.find(y => y.id === ids[Number(no[1]) - 1]) : pick(l, said); if (!x) throw new HomeError(404, `There is no number ${no![1]} on it. Send .list ${l.name} to see it.`);
    if (word === 'remove' || word === 'delete') { lists.several(a.person.id, { off: [x.id] }); return `Taken off ${l.name}: ${x.text}`; }
    const on = !word.startsWith('un'); lists.several(a.person.id, on ? { tick: [x.id] } : { untick: [x.id] }); return `${on ? 'Done' : 'Not done yet'}: ${x.text}`;
  };
  /** The one thing these words mean. */
  const pick = (l: List, said: string): Item => {
    const t = said.trim().toLowerCase(), same = l.items.filter(x => x.text.toLowerCase() === t), hit = same.length ? [same.find(x => !x.done) ?? same[0]] : t ? l.items.filter(x => x.text.toLowerCase().includes(t)) : [];
    if (!hit.length) throw new HomeError(404, `There is no "${cut(said, 60)}" on ${l.name}.`);
    if (hit.length > 1) throw new HomeError(409, `${hit.length} things on ${l.name} fit that: ${hit.slice(0, 10).map(x => x.text).join(', ')}. Say which one.`);
    return hit[0];
  };
  const off = (space: string) => core.parts.rooms?.isOff('lists', space) === true;

  home.extend({
    commands: ['list', 'lists'], run, topics: { list: HELP, lists: HELP },
    help: ['.list - your lists, such as what to buy and what to do', '.help list - more about that'],
    safe: (_n: string, rest: string) => !rest || /^(?:show|all)$/i.test(rest) || !!lists.named('owner', rest),
    pin: (text: string) => { const p = readPut(text); return !!p && !!lists.named('owner', p.list); },
    plainly(text: string, a: Asker) {
      const p = readPut(text), s = p ? null : readSee(text); if (!p && !s) return null;
      const name = (p ?? s)!.list; if (off(a.space)) return !name || lists.named(a.person.id, name) ? core.parts.rooms.offWords('lists') : null;
      try {
        home.allowed(a.person); if (s) return !name || lists.named(a.person.id, name) ? show(name, a) : null;
        const l = lists.named(a.person.id, name, nearOf(a)); return l ? put(l, split(l, p!.what), a) : null;
      } catch (e) { if (!status(e)) throw e; return (e as Error).message; }
    },
    removed: (id: string) => { lists.removeFor(id); },
  });

  // ---------- tools for brains

  const near = (c: ToolCtx): Near => (core.parts.channels?.shared?.(c.space, c.later) === true ? c.space.slice(0, 80) : null);
  const line = (l: List) => `${l.name}:\n${l.items.length ? sorted(l).slice(0, 200).map(x => `- ${x.done ? '[ticked] ' : ''}${x.text}`).join('\n') : '(nothing on it)'}`;
  const wanted = (c: ToolCtx, v: unknown): List | null => (typeof v === 'string' && v.trim() ? lists.named(c.userId, v, near(c)) : null);
  const unknown = (c: ToolCtx, v: unknown) => new Error(`There is no list "${cut(v, 60)}". There is: ${shownHere(c.userId, near(c)).map(l => l.name).join(', ') || 'none yet'}.`);
  core.tools.register({
    name: 'read_lists', title: 'Read lists', group: 'Lists', risk: 'look', everyone: true,
    description: 'Shows the lists of the person you are working for, such as the to-do list and the shopping list, and what stands on them. Use it for questions like "what is on my list". Leave "list" out for all of them.',
    parameters: { type: 'object', properties: { list: { type: 'string', description: 'The name of one list, for example "shopping".' } } },
    async run(a, c) {
      const one = wanted(c, a.list); if (a.list && !one) throw unknown(c, a.list);
      const l = one ? [one] : shownHere(c.userId, near(c)); return [l.length ? l.map(line).join('\n\n') : 'There are no lists yet.', more(c.userId, near(c))].filter(Boolean).join('\n\n');
    },
  });
  const texts = (v: unknown): string[] => { if (v === undefined || v === null) return []; const l = Array.isArray(v) ? v : [v]; if (!l.every(x => typeof x === 'string')) throw new Error('Give each thing as words.'); return l.slice(0, 50); };
  core.tools.register({
    name: 'change_list', title: 'Change a list', group: 'Lists', risk: 'change', usual: 'allow', lasts: true, everyone: true,
    description: 'Changes one list of the person you are working for, such as the shopping list or the to-do list: puts things on it, ticks them off, or takes them off. Use it for requests like "put milk and eggs on the shopping list", with one entry for each thing. '
      + 'Only change what the person asked for. Set "new_list" to true only when they want a list that does not exist yet.',
    parameters: { type: 'object', required: ['list'], properties: {
      list: { type: 'string', description: 'The name of the list, for example "shopping" or "to-do".' },
      add: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'Things to put on it, each up to 300 letters.' },
      tick: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'Things on it that are done or bought.' },
      untick: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'Things on it that are not done after all.' },
      remove: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'Things to take off it.' },
      new_list: { type: 'boolean', description: 'Make a list with this name first.' },
    } },
    summary: a => `Change the list "${cut(a.list, 60)}"${([['add', 'put on it'], ['tick', 'tick'], ['untick', 'take the tick from'], ['remove', 'take off it']] as const).filter(([k]) => a[k]?.length).map(([k, w]) => `, ${w}: ${cut(Array.isArray(a[k]) ? a[k].join(', ') : a[k])}`).join('')}`,
    async run(a, c) {
      const add = texts(a.add), had = wanted(c, a.list); if (!had && a.new_list !== true) throw unknown(c, a.list);
      if (!had && [a.tick, a.untick, a.remove].some(v => texts(v).length)) throw unknown(c, a.list);
      // Everything is looked up before anything is changed.
      const ids = (v: unknown) => [...new Set(texts(v).map(t => pick(had!, t).id))], o = { tick: ids(a.tick), untick: ids(a.untick), off: ids(a.remove) }, n = o.tick.length + o.untick.length + o.off.length;
      if (!add.length && !n && had) throw new Error('Say what to change: give "add", "tick", "untick" or "remove".');
      const l = had ?? lists.make(c.userId, a.list), put = add.length ? lists.add(c.userId, l.id, add, c.space, near(c)) : { added: [], had: [] };
      if (n) lists.several(c.userId, o);
      return [`Done.${put.had.length ? ` On it already: ${put.had.join(', ')}.` : ''}`, line(lists.of(c.userId, near(c)).find(x => x.id === l.id)!)].join('\n');
    },
  });

  // ---------- the owner's tab

  core.parts.lists = { lists,
    /** For the side of the Home screen: what is open on the first lists. */
    short: () => lists.of('owner').map(l => ({ id: l.id, name: l.name, own: l.own, open: l.items.filter(x => !x.done) })).filter(l => l.open.length).slice(0, 2).map(l => ({ ...l, count: l.open.length, open: l.open.slice(0, 3).map(x => x.text) })),
  };
  const view = () => ({ lists: lists.of('owner').map(l => ({ ...l, items: l.items.map(x => ({ id: x.id, text: x.text, done: x.done })) })) });
  const ID = '([0-9a-f]{12})', L = `/api/home-lists/${ID}`, I = `/api/home-list-items/${ID}`;
  type M = RegExpMatchArray;
  Object.assign(d.routes, {
    'GET /api/home-lists': () => view(),
    'POST /api/home-lists': async (req: any) => { d.pin(req); const l = lists.make('owner', (await d.readJson(req))?.name); return { ...view(), made: l.id }; },
    [`PATCH ${L}`]: async (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); lists.rename('owner', m[1], (await d.readJson(req))?.name); return view(); },
    [`DELETE ${L}`]: (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); const undo = lists.drop('owner', m[1]); return { ...view(), undo }; },
    [`POST ${L}/items`]: async (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); const { had } = lists.add('owner', m[1], [(await d.readJson(req))?.text], 'dashboard'); return { ...view(), had: had.length > 0 }; },
    [`POST ${L}/clear`]: (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); const r = lists.clear('owner', m[1]); return { ...view(), ...r }; },
    [`PATCH ${I}`]: async (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); lists.change('owner', m[1], await d.readJson(req) ?? {}); return view(); },
    [`DELETE ${I}`]: (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); const undo = lists.several('owner', { off: [m[1]] }); return { ...view(), undo }; },
    [`POST /api/home-lists/undo/${ID}`]: (req: any, _r: unknown, _u: URL, m: M) => { d.pin(req); lists.undo('owner', m[1]); return view(); },
  });
}

export const part: Part = {
  name: 'lists', install,
  /** Only that something changed, so that an open screen reads it again. */
  state() { const l = [...live.values()].pop(); return l ? { changes: l.changes } : null; },
  stop() { for (const core of [...live.keys()]) if (core.jobs.closing) live.delete(core); },
};
