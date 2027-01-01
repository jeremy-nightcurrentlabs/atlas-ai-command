// The conversations of "Ask Atlas" that are kept (talks.js): each workspace has its own, it is there again when Atlas is opened anew, and the
// empty column leads to the earlier ones. Work in steps comes back with its own news (ws-flow.js) and finds its turn here by its number.
import { h, api, plural } from './util.js';
import { icon } from './icons.js';
import { keeper, openTalks, whenGone } from './talks.js';
import { chatPicture } from './picture-keep.js';

/** Under a question of a kept conversation: pictures that went with it. */
export const lostLine = (t) =>
  t.lost ? h('p', { class: 'hint', text: `${plural(t.lost, 'picture')} went with this. Pictures you attach are not kept.` }) : null;

/** A question and its answer, as the core keeps them: words, and the names of files. */
function rows(t) {
  const open = !t.done && !t.flow && !t.was;
  return [
    {
      role: 'you',
      text: t.question || '',
      kind: t.kind,
      files: t.withFile ? [t.withFile] : [],
      seen: t.seen || [],
      lost: t.shots?.length || t.lost,
      added: (t.added || []).map((a) => a.text),
    },
    {
      role: 'atlas',
      text: open ? '' : t.text || t.flow?.answer || '',
      job: typeof t.jobId === 'string' && t.jobId !== 'starting' ? t.jobId : undefined,
      flow: t.flow?.id || t.was,
      state: open ? 'running' : t.error ? 'failed' : 'done',
      brain: t.brain,
      ranOn: t.ranOn,
      error: t.error,
      note: t.note,
      changed: open ? [] : (t.files || []).map(({ path, change }) => ({ path, change })),
      undone: t.undone,
      pictures: (t.pics || []).map((p) => p.jobId).filter(Boolean),
    },
  ];
}

/** The turns of a kept conversation, as the screen has them. */
function turnsOf(live, talk) {
  const out = [];
  for (const [i, you] of talk.turns.entries()) {
    const a = talk.turns[i + 1];
    if (you.role !== 'you' || a?.role !== 'atlas') continue;
    const running = a.state === 'running';
    const turn = {
      question: you.text,
      sent: you.text,
      text: a.text,
      jobId: a.job || null,
      done: !running,
      error: a.error || '',
      note: a.state === 'cut' ? 'Atlas was closed before this was finished.' : a.note || '',
      brain: a.brain || 'Atlas',
      ranOn: a.ranOn || '',
      withFile: you.files?.[0] || '',
      seen: you.seen || [],
      lost: you.lost,
      files: a.changed || [],
      canUndo: !!a.canUndo,
      old: !running,
    };
    if (you.kind) turn.kind = you.kind;
    if (a.flow) turn.was = a.flow;
    if (you.added) turn.added = you.added.map((text) => ({ text, read: true }));
    if (a.undone) Object.assign(turn, { undone: a.undone, undoneKey: JSON.stringify(a.undone) });
    if (a.pictures) turn.pics = a.pictures.map((id) => chatPicture(live, { space: 'workspace', id, made: true }));
    out.push(turn);
  }
  if (talk.outside && out.length > 0) out[0].outside = talk.outside;
  return out;
}

/** o: { live, redraw(id), here(), talk(id): { turns, jobId }, places(): those with a conversation, waitFor(id, jobId), answered(job), follow(jobId), jump() } */
export function talksDesk(o) {
  const all = new Map(); // workspace -> its keeper, from when its conversation was brought back
  const begun = (t) => !!t.flow || t.done || (!!t.jobId && t.jobId !== 'starting');

  /** A kept conversation stands in the column again, before what was asked meanwhile. */
  function put(id, talk) {
    const mine = turnsOf(o.live, talk);
    const now = o.talk(id);
    if (!now || !mine.length) return;
    all.get(id).opened(talk.id, mine);
    now.turns = [...mine, ...now.turns];
    const last = mine.at(-1);
    if (!last.done && last.jobId && !now.jobId) void catchUp(id, last);
    o.redraw(id);
    if (id === o.here()) o.jump();
  }
  /** An answer that was being written when this screen was opened anew. */
  async function catchUp(id, turn) {
    o.waitFor(id, turn.jobId);
    if (id === o.here()) o.follow(turn.jobId);
    let job = null;
    try {
      job = await api(`/api/jobs/${encodeURIComponent(turn.jobId)}`, { noPin: true });
    } catch {
      /* it is gone */
    }
    if (job?.heard) turn.outside = 'read';
    if (turn.done) return;
    if (job?.result) return void o.answered(job);
    // Held until the person resumes it: the card above the conversation tells of it.
    if (job && job.state !== 'held') {
      if ((job.text || '').length > turn.text.length) Object.assign(turn, { text: job.text, bodyKey: '' });
    } else {
      Object.assign(turn, { done: true, note: 'Atlas was closed before this was finished.' });
      if (o.talk(id)?.jobId === turn.jobId) o.waitFor(id, null);
    }
    o.redraw(id);
  }

  /** It was deleted: it goes from the screen. What is being answered this moment stays. */
  function forget(id) {
    const talk = o.talk(id);
    if (!talk) return;
    talk.turns = talk.jobId ? talk.turns.slice(-1) : [];
    o.redraw(id);
  }
  whenGone(o.live, (gone) => {
    for (const [id, k] of all) if (o.talk(id) && gone(k.id())) forget(id);
  });
  // An answer that read words of strangers: what comes after it in this conversation is asked about as well.
  o.live.on('finished', (j) => {
    if (!j.heard) return;
    for (const id of o.places()) for (const t of o.talk(id)?.turns || []) if (t.jobId === j.id || t.flow?.steps?.some((s) => s.jobId === j.id)) t.outside = 'read';
  });

  return {
    /** Something changed on the screen. */
    save() {
      for (const id of o.places()) all.get(id)?.save();
    },
    /** When a workspace comes on the screen for the first time. */
    async load(id) {
      if (all.has(id)) return;
      const k = keeper({ place: 'ws:' + id, turns: () => o.talk(id)?.turns || [], rows, begun, gone: () => forget(id) });
      try {
        const { talk } = await api(`/api/talks/now?place=${encodeURIComponent('ws:' + id)}`, { noPin: true });
        if (all.has(id)) return;
        all.set(id, k);
        if (talk) put(id, talk);
      } catch {
        all.set(id, k); // nothing can be brought back: a new one begins
      }
    },
    /** In the empty column: the way to the earlier ones. */
    link(id) {
      if (!all.has(id)) return null;
      const open = async (talkId) => {
        if (o.talk(id)?.jobId) throw new Error('Wait for the answer to finish first.');
        const { talk } = await api('/api/talks/now', { method: 'POST', body: { place: 'ws:' + id, id: talkId }, noPin: true });
        o.talk(id).turns = [];
        put(id, talk);
      };
      return h(
        'button',
        {
          type: 'button',
          class: 'btn small',
          'data-key': 'ask-earlier',
          onclick: () => openTalks({ place: 'ws:' + id, current: () => all.get(id).id(), open }),
        },
        icon('history', 15),
        h('span', { text: 'Earlier conversations' }),
      );
    },
  };
}
