'use strict';
// What the window of Atlas decides by itself: where it opens, what it tells its owner outside the window, when the core is started again,
// and what is asked before Atlas is closed. No Electron in here, so that the tests can run it.

const WIDE = 1280, HIGH = 860, LEAST = [900, 600];

/** Where the window opens. saved: how it was left, or nothing. areas: the room on every screen that is connected now. */
function placeFor(saved, areas) {
  const whole = n => Number.isFinite(n) && Math.abs(n) < 100_000;
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(whole)) return { width: WIDE, height: HIGH, maximized: false };
  const maximized = saved.maximized === true, size = [Math.max(LEAST[0], saved.width), Math.max(LEAST[1], saved.height)].map(Math.round);
  // Enough of its upper edge must be in sight to take hold of it with the mouse.
  const at = areas.find(a => Math.min(saved.x + size[0], a.x + a.width) - Math.max(saved.x, a.x) >= 150 && saved.y >= a.y - 10 && saved.y <= a.y + a.height - 40);
  const room = at ?? areas[0], [width, height] = room ? [Math.min(size[0], room.width), Math.min(size[1], room.height)] : size;
  return { width, height, maximized, ...(at ? { x: Math.round(saved.x), y: Math.round(saved.y) } : {}) };
}

/**
 * The place to keep. With a screen scaled to 150% the window comes out a few pixels larger than it was asked for, so without this it would
 * grow a little at every start. What is as good as asked for is kept as it was asked for. asked: what the window was opened with.
 */
const SLACK = 8;
function placeToKeep(now, asked = {}) {
  return Object.fromEntries(['x', 'y', 'width', 'height'].map(k => [k, Number.isFinite(asked[k]) && Math.abs(now[k] - asked[k]) <= SLACK ? asked[k] : now[k]]));
}

/** Is the owner not looking at this window? focused: the window that says it has the keyboard. While the screen is locked it still says so. */
const isAway = (focused, locked) => locked || !focused || focused.isMinimized() || !focused.isVisible();

/** May the core be started again now? At most `most` times in `within` milliseconds. */
function makeTries(most = 3, within = 10 * 60_000) {
  let last = [];
  return { may(now) { last = last.filter(t => now - t < within); if (last.length >= most) return false; last.push(now); return true; } };
}

/** The messages outside the window. They never say what it is about: others may see the screen. hash: the screen that a click opens. */
const NEWS = {
  question: { title: 'Atlas needs your yes or no', body: 'Open Atlas to answer.', hash: '' },
  work: { title: 'Atlas needs your yes or no', body: 'Open Atlas to answer.', hash: '#/workspace' },
  reminder: { title: 'A reminder is due', body: 'Open Atlas to read it.', hash: '#/home/reminders' },
  task: { title: 'A long task in the Workspace has ended', body: 'Open Atlas to see how it went.', hash: '#/workspace' },
  stopped: { title: 'Atlas has stopped', body: 'Open Atlas to start it again.', hash: '' },
  hidden: { title: 'Atlas keeps running', body: 'It is the small icon near the clock. To quit, right-click the icon and choose "Quit Atlas AI Command".', hash: '' },
};
const LONG = 2 * 60_000;

/**
 * Looks at what the core says, every few seconds, and gives the messages that are due. Each thing is told once, and never when it came while
 * Atlas was in front: then the owner has seen it. since: reminders from before it are old.
 */
function makeNews(since = Date.now()) {
  const told = new Set(), busy = new Map();       // busy: by workspace, how long Atlas has worked there without a break
  const fresh = id => !told.has(id) && !!told.add(id);
  return ({ state, delivered, away, now }) => {
    const out = new Set();
    for (const a of state.approvals ?? []) if (fresh('a' + a.id)) out.add(a.space === 'workspace' ? 'work' : 'question');
    for (const r of delivered ?? []) {
      const whom = r.forId && r.forId !== 'room' ? r.forId : r.userId;
      if (r.at >= since && (!whom || whom === 'owner') && fresh(`r${r.id}:${r.dueAt}:${!!r.early}`)) out.add('reminder');
    }
    const at = new Map();
    for (const j of state.jobs ?? []) if (j.workspaceId && j.space === 'workspace') at.set(j.workspaceId, at.get(j.workspaceId) || j.state === 'running');
    for (const [id, running] of at) { const b = busy.get(id) ?? { ms: 0, seen: now }; if (running) b.ms += Math.min(now - b.seen, 10_000); b.seen = now; busy.set(id, b); }
    // Between two steps of one task there is nothing to see for a moment, so the end counts only after a while.
    for (const [id, b] of busy) if (!at.has(id) && now - b.seen > 5000) { busy.delete(id); if (b.ms >= LONG) out.add('task'); }
    if (out.has('work')) out.delete('question');
    return away ? [...out] : [];
  };
}

/** The question before Atlas is closed, or nothing when nothing is lost. update: it closes to start a new version. */
function leaveQuestion({ unsaved, working, update }) {
  if (!unsaved && !working) return null;
  return { message: update ? 'Restart Atlas now?' : 'Quit Atlas?', buttons: [update ? 'Restart now' : 'Quit', 'Cancel'],
    detail: [...(unsaved ? ['Some open files have changes you have not saved. They will be lost.'] : []), ...(working ? ['Atlas is still working on something. That work stops now.'] : [])] };
}

/** The sign-in that the core gave, out of its answer. */
function sessionOf(answer) {
  const value = answer.headers.getSetCookie().map(c => /^atlas=([\w-]+);/.exec(c)?.[1]).find(Boolean);
  if (!value) throw new Error('the core gave no sign-in');
  return value;
}

/** The page of the small window that is there while Atlas starts. */
function startingPage(words, dark) {
  const safe = words.replaceAll(/[&<>"]/g, c => `&#${c.codePointAt(0)};`), [page, text] = dark ? ['#080d1a', '#e8ecf6'] : ['#f3eee2', '#1d2433'];
  return `<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;display:grid;place-items:center;font:16px system-ui,sans-serif;background:${page};color:${text}}</style><p role="status">${safe}</p>`;
}

module.exports = { placeFor, placeToKeep, isAway, makeTries, makeNews, NEWS, leaveQuestion, sessionOf, startingPage };
