// Project notes: the file in a project that Atlas reads before every task (src/core/brief.ts). It is opened, saved and kept like any
// other file here. This only finds it, says what Atlas makes of it, and helps to begin one.
import {h, swap, modal, num} from './util.js';
import {icon} from './icons.js';

// The same as in src/core/brief.ts, and test/ws-notes.test.ts holds them together: the first that is there counts.
export const NOTES = ['AGENTS.md', 'ATLAS.md', 'CLAUDE.md'];
export const MOST = 6000;
export const NEW = 'ATLAS.md';

const EXAMPLES = ['All prices are in dollars.', 'Keep the buttons big, my parents use this program.', 'Do not change anything in the folder "old".'];
const examples = () => h('ul', {class: 'ws-notes-eg'}, EXAMPLES.map(text => h('li', {text})));

const isNotes = path => NOTES.some(n => n.toLowerCase() === path.toLowerCase());

/** The notes that Atlas reads, out of what is in the top folder. '' : there are none. */
export function notesFile(entries = []) {
  const files = entries.filter(e => !e.dir);
  return NOTES.map(n => files.find(e => e.path.toLowerCase() === n.toLowerCase())).find(Boolean)?.path ?? '';
}

/** What there is to say about an open file, or null when it has nothing to do with the notes. used: the one Atlas reads. crlf: how its lines end on disk. */
export function notesSay({path, used, text, write, crlf = false}) {
  if (!used || !isNotes(path)) {
    return null;
  }

  if (path !== used) {
    return {kind: 'other', words: `Atlas does not read this file before a task. It reads ${used}, because that one comes first.`};
  }

  const said = text.trim();
  if (!said) {
    return {kind: 'empty', words: write ? 'Write here what Atlas should always know about this project, in a few short lines. For example:' : 'This is the file for the project notes. It is empty.'};
  }

  // A line that ends in two letters on disk counts as two for the model as well.
  const long = said.length + (crlf ? said.split('\n').length - 1 : 0);
  return {
    kind: long > MOST ? 'long' : 'used',
    words: `Atlas reads these notes before every task in this project.${write ? ' Change or delete what is not right.' : ''}`,
    ...(long > MOST ? {more: `They are too long: ${num(long)} letters, and Atlas reads at most the first ${num(MOST)}. Shorten them, or put what matters most at the top.`} : {}),
  };
}

/** The line over the open file. say(about) brings it up to date while the person types, and is quiet when nothing changed. */
export function notesBar() {
  const el = h('div', {class: 'ws-notes', role: 'note', hidden: true});
  let was = '';
  return {
    el,
    say(about) {
      const now = about ? notesSay(about) : null;
      const key = JSON.stringify([now, about?.write]);
      if (key === was) {
        return;
      }

      was = key;
      el.hidden = !now;
      swap(el, now ? [
        h('p', {}, icon('info', 17), h('span', {text: now.words})),
        now.kind === 'empty' && about.write ? examples() : null,
        now.more ? h('p', {class: 'ws-notes-long'}, icon('warn', 17), h('span', {text: now.more})) : null,
      ] : []);
    },
  };
}

/** There are no notes yet: says what they are for. true: the person wants to begin them. */
export function beginNotes(write) {
  return modal(done => [
    h('h2', {id: 'dialog-title', text: 'Project notes'}),
    h('p', {text: 'This project has no notes yet. Notes are a few short lines about how you want things done here. Atlas reads them before every task, so you need not say them again.'}),
    h('p', {text: 'For example:'}),
    examples(),
    h('p', {class: 'hint', text: write ? `They are kept in the file ${NEW} in this folder, so they stay with the project.` : 'Atlas may only read here. Allow changes first, then you can begin them.'}),
    h('div', {class: 'row end'}, h('button', {type: 'button', class: 'btn', onclick: () => done(false), text: write ? 'Not now' : 'Close'}),
      write ? h('button', {type: 'button', class: 'btn primary', 'data-key': 'notes-begin', onclick: () => done(true), text: 'Begin the notes'}) : null),
  ], {calm: true});
}
