// Undo and redo for the Workspace editor. The browser's own forgets everything when the editor leaves the page (another tab was looked
// at) or when a program puts text in, and it takes back one letter at a time when the coloured copy is drawn between two letters.
// Here a word goes back as a whole. No screen in here.

const MOST = 2000; // Steps
const ROOM = 20_000_000; // Letters in all the steps together

/** Where two texts differ: { at, out, put }. most: the change begins there at the latest, which settles it between equal letters. */
export function differs(was, now, most = Infinity) {
  const end = Math.min(was.length, now.length);
  const top = Math.min(end, most);
  let at = 0;
  while (at + 4096 <= top && was.slice(at, at + 4096) === now.slice(at, at + 4096)) {
    at += 4096;
  }

  while (at < top && was.codePointAt(at) === now.codePointAt(at)) {
    at++;
  }

  // Only as far as this place: what comes before it is settled.
  let same = 0;
  const room = end - at;
  while (same + 4096 <= room && was.slice(was.length - same - 4096, was.length - same) === now.slice(now.length - same - 4096, now.length - same)) {
    same += 4096;
  }

  while (same < room && was[was.length - same - 1] === now[now.length - same - 1]) {
    same++;
  }

  return {at, out: was.slice(at, was.length - same), put: now.slice(at, now.length - same)};
}

const isOne = text => [...text].length === 1 && text !== '\n';

/** Whether a step carries on the one before it: letters of the same word, and the spaces after it. */
function joins(last, step) {
  if (!last?.open || last.kind !== step.kind) {
    return false;
  }

  if (step.kind === 'type') {
    return !step.out && isOne(step.put) && step.at === last.at + last.put.length && !(/\s$/.test(last.put) && /\S/.test(step.put));
  }

  if (step.kind === 'delete') {
    const back = step.at + step.out.length === last.at;
    return !step.put && isOne(step.out) && (back || step.at === last.at) && !(/\s/.test(back ? last.out[0] : last.out.at(-1)) && /\S/.test(step.out));
  }

  // A word that is being put together (Japanese, or the keyboard of a phone): each time the whole word is written again.
  return step.kind === 'compose' && step.at >= last.at && step.at + step.out.length <= last.at + last.put.length;
}

/** The steps of one file. kind: 'type', 'delete', 'compose' or '' for what stands on its own. was and now: what is chosen, as [from, to]. */
export function makeHistory() {
  let past = [];
  let next = [];
  let size = 0;
  const weight = s => s.out.length + s.put.length;
  return {
    note(before, after, was, now, kind = '') {
      if (before === after) {
        return;
      }

      const step = {...differs(before, after, kind ? Math.min(was[0], now[0]) : Infinity), was, now, kind};
      // One letter, or a word in the making, can be carried on.
      step.open = kind === 'compose' || (kind === 'type' ? isOne(step.put) : kind === 'delete' && isOne(step.out));
      next = [];
      const last = past.at(-1);
      if (joins(last, step)) {
        size -= weight(last);
        if (kind === 'type') {
          last.put += step.put;
        } else if (kind === 'delete') {
          last.out = step.at === last.at ? last.out + step.out : step.out + last.out;
          last.at = step.at;
        } else {
          const from = step.at - last.at;
          last.put = last.put.slice(0, from) + step.put + last.put.slice(from + step.out.length);
        }

        last.now = now;
        size += weight(last);
        return;
      }

      past.push(step);
      size += weight(step);
      while (past.length > MOST || (size > ROOM && past.length > 1)) {
        size -= weight(past.shift());
      }
    },
    /** What is typed from here on is a step of its own. */
    close() {
      if (past.length > 0) {
        past.at(-1).open = false;
      }
    },
    /** The text before the last step, and what was chosen in it; or null. */
    undo(text) {
      const s = past.pop();
      if (!s) {
        return null;
      }

      s.open = false;
      next.push(s);
      return {text: text.slice(0, s.at) + s.out + text.slice(s.at + s.put.length), chosen: s.was};
    },
    redo(text) {
      const s = next.pop();
      if (!s) {
        return null;
      }

      past.push(s);
      return {text: text.slice(0, s.at) + s.put + text.slice(s.at + s.out.length), chosen: s.now};
    },
  };
}

/** Small letters, letter for letter: a few letters become two when made small, and then every place after them would be wrong. */
function small(text) {
  const all = text.toLowerCase();
  return all.length === text.length ? all : [...text].map(c => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
}

/** Every place where some words stand in a text. Capitals do not matter. */
export function placesOf(text, words, most = Infinity) {
  const hay = small(text);
  const needle = small(words);
  const all = [];
  for (let i = needle ? hay.indexOf(needle) : -1; i !== -1 && all.length < most; i = hay.indexOf(needle, i + needle.length)) {
    all.push(i);
  }

  return all;
}

/** The text with other words in all those places. */
export function replaceAt(text, places, length, words) {
  const out = [];
  let at = 0;
  for (const p of places) {
    out.push(text.slice(at, p), words);
    at = p + length;
  }

  return [...out, text.slice(at)].join('');
}
