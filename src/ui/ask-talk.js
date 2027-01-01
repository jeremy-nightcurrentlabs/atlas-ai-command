// What of the conversation in "Ask Atlas" goes along with a new question, and what its lists still have open.
// A question and its answer always stay together: both are sent, or neither.
const PAIRS = 3, ROOM = 60_000, START = 4000, END = 2000;      // letters

const clip = s => (s.length <= START + END + 200 ? s : `${s.slice(0, START)}\n[The middle of this earlier answer was left out here.]\n${s.slice(-END)}`);

/** The newest questions with their answers, as messages. path: the file that is sent with the new question, so an older copy of it is not sent again. */
export function earlier(turns, path) {
  const out = []; let room = ROOM;
  for (const t of turns.filter(x => x.done && !x.error).slice(-PAIRS).reverse()) {
    const added = (t.added || []).filter(a => a.read).map(a => `\n\nAdded while you worked on it: ${a.text}`).join('');
    const said = (t.filePath && t.filePath === path ? `${t.question}\n\n(The file ${t.filePath} was sent with this, as it was then.)` : t.sent) + added;
    // The last answer goes whole, because the new question is most likely about it. The core sums up what is too long for a model.
    const answer = (out.length ? clip(t.text) : t.text) || '...';
    room -= said.length + answer.length;
    if (out.length && room < 0) break;
    // Pictures that were sent with the question, or added and read: they go along again. The core shows a model the newest it has room for.
    const shots = [...(t.shots || []), ...(t.added || []).filter(a => a.read).flatMap(a => a.shots || [])];
    out.unshift({ role: 'user', content: said, ...(shots.length ? { images: shots } : {}) }, { role: 'assistant', content: answer, ...(t.jobId ? { job: t.jobId } : {}) });
  }
  return out;
}

/** The lines of an answer's list that nobody confirmed. A line that a later list names too belongs to that one. */
export function openOf(turns, turn) {
  const later = new Set(turns.slice(turns.indexOf(turn) + 1).flatMap(t => (t.plan || []).map(l => l.what.toLowerCase())));
  return (turn.plan || []).filter(l => !l.done && !l.skip && !later.has(l.what.toLowerCase())).map(l => l.what);
}

/** The request behind "Finish these". */
export const finishWords = lines => `${lines.length === 1 ? 'This was not confirmed yet. Put it on your list in the same words, finish it, and try it the way I would:' : 'These were not confirmed yet. Put them on your list in the same words, finish each one, and try it the way I would:'}\n${lines.map(l => `- ${l}`).join('\n')}`;
