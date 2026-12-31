// Work that Atlas was closed in the middle of, in "Ask Atlas" on the Workspace screen.
//
// After a restart the core holds such a task (src/core/parts/tasks.ts): nothing of it goes on by itself. A card over the
// conversation says what was asked and how far it came, and the person chooses: Resume, Review changes, Restore before this
// task, or Leave it as it is. Restoring shows first what would happen to each file. A file that was changed after the task
// stays as it is unless the person ticks it. The same window serves finished tasks, which only their files are known of.
import { h, swap, api, act, toast, modal, confirmBox, plural, when } from './util.js';
import { icon } from './icons.js';
import { planLines } from './answer-tools.js';
import { renderMarkdown } from './ws-markdown.js';
import { planWords } from './ws-flow.js';
import { label, widen } from './ws-learned.js';

const FEW = 5; // so many files are named at once, the others behind "See all"

/** What restoring does to a file, or did not do to it. */
export const willWords = f =>
  f.change === 'made' ? 'Is taken away' : f.change === 'deleted' ? 'Comes back' : f.change === 'moved' && f.was ? `Goes back to ${f.was}` : 'Goes back to how it was';
const DID = { made: 'New', changed: 'Changed', deleted: 'Deleted', moved: 'Moved' };
const NOW = { changed: 'Changed', gone: 'Not there any more', new: 'New' };

/** What a line is about, when it is not one file: the core names the whole project '.', and a folder it does not look into by its path. */
export function placeWords(f) {
  const why = f.lost ?? f.why;
  if (why === undefined) return '';
  if (f.path === '.') return 'The rest of the project';
  if (f.path === '.git') return 'The version history (git)';
  return why.includes('inside this folder') ? `The folder ${f.path}` : '';
}

const nameOf = f => (placeWords(f) ? h('span', { class: 'ws-task-place', text: placeWords(f) }) : h('span', { class: 'ws-task-path', translate: 'no', text: f.path }));

/** What the list cannot tell about commands. ran: the core knows that one changed something; otherwise it is said as a possibility. */
export const commandWords = ran => [
  `${ran ? 'Commands ran in this task.' : 'If a command ran in this task:'} Files that changed while a command ran count as changed by it, also when you changed them yourself. Look through the list before you restore.`,
  'Folders such as node_modules and build, and things outside the project, are not restored.',
];

/** The files of a preview, by what can happen to them. Those that were put back already need nothing. */
export function sorted(files) {
  const by = state => (files || []).filter(f => f.state === state);
  return { ready: by('ready'), edited: by('edited'), lost: by('lost') };
}
/** The core holds a task as long as something of it is left. What the person must know after a restore. */
export function restoredWords(out, held) {
  const n = (out.undone || []).length;
  const back = n ? `Restored: ${plural(n, 'file')}.` : 'No file was changed.';
  if (!(out.left || []).length) return back;
  return `${back} Some files were left as they are.${held ? ' When you are happy with that, press "Leave it as it is".' : ''}`;
}

/** How a task can be resumed: 'same' with the model it had, 'other' with the one chosen under "Answered by". */
export const resumeWays = t => [...(t.trouble ? [] : ['same']), ...(t.choose ? ['other'] : [])];

const filesList = (files, line, words) => {
  const rows = files.map(f => h('li', {}, nameOf(f), h('span', { class: 'ws-task-did', text: line(f) })));
  const list = l => h('ul', { class: 'ws-task-files', 'aria-label': words }, l);
  if (rows.length <= FEW + 1) return list(rows);
  return [
    list(rows.slice(0, FEW)),
    h('details', { class: 'ws-task-more' }, h('summary', { text: `See ${plural(rows.length - FEW, 'more file')}` }), list(rows.slice(FEW))),
  ];
};
const part = (title, ...inside) => h('section', { class: 'ws-task-part' }, h('h4', { text: title }), inside);

/** One held task. on: { resume, review, restore, leave }, each with the button that was pressed; resume also hears if another model was chosen. */
export function taskCard(t, on, { write = true } = {}) {
  const files = t.files || [];
  const since = t.since || [];
  const button = (cls, key, ico, words, run) =>
    h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': `task-${key}-${t.id}`, disabled: !!t.resuming, onclick: e => run(e.currentTarget) }, label(ico, words, 15));
  const title = `ws-task-${t.id}`;
  const ways = resumeWays(t);
  return h(
    'section',
    { class: 'ws-task', 'aria-labelledby': title },
    h('h3', { id: title, tabindex: -1 }, icon('clock', 17), h('span', { text: 'This was not finished' })),
    h('p', { class: 'ws-task-lead', text: `Atlas was closed while it worked on this (${when(t.closedAt || t.startedAt)}). It goes on only when you say so.` }),
    h('p', { class: 'ws-task-goal', tabindex: String(t.goal || '').length > 300 ? 0 : null, text: t.goal || '' }),
    t.trouble ? h('p', { class: 'note bad ws-task-trouble', text: t.trouble }) : null,
    t.note && t.note !== t.trouble ? h('p', { class: 'note warn ws-task-trouble', text: t.note }) : null,
    t.resuming ? h('p', { class: 'note ws-task-trouble', role: 'status', text: 'It goes on as soon as you allow the online model to work on it.' }) : null,
    t.cut
      ? h(
          'div',
          { class: 'note warn ws-task-cut' },
          icon('info', 17),
          h(
            'div',
            {},
            h('p', {}, 'This was cut off: ', h('strong', { text: t.cut.title || t.cut.tool })),
            t.cut.what ? h('pre', { translate: 'no', text: t.cut.what }) : null,
            h('p', { text: 'It is not known how far it came. Atlas does not repeat it by itself.' }),
          ),
        )
      : null,
    planLines(t.plan, false),
    t.planText
      ? h('details', { class: 'ws-step-plan' }, h('summary', { text: 'See the plan' }), renderMarkdown(planWords(t.planText)).el)
      : null,
    files.length ? part('Files it changed so far', filesList(files, f => (f.lost ? `${DID[f.change] || 'Changed'}, cannot be restored` : DID[f.change] || 'Changed'), 'Files it changed so far')) : null,
    since.length
      ? part(
          'Changed since then',
          filesList(since, f => NOW[f.now] || 'Changed', 'Changed since then'),
          h('p', { class: 'ws-task-hint', text: 'Atlas reads these files again before it goes on, and is told to keep your changes.' }),
        )
      : null,
    t.sinceMore ? h('p', { class: 'ws-task-hint', text: 'Atlas could not look at everything in the project, so more files may have changed since then.' }) : null,
    files.length ? null : h('p', { class: 'ws-task-hint', text: 'It had not changed any files yet.' }),
    h(
      'div',
      { class: 'ws-task-go' },
      ways.includes('same') ? button('primary', 'resume', 'right', 'Resume this task', b => on.resume(b, false)) : null,
      ways.includes('other') ? button(ways.length > 1 ? '' : 'primary', 'other', 'right', 'Resume with the model chosen above', b => on.resume(b, true)) : null,
      files.length ? button('', 'review', 'eye', 'Review changes', on.review) : null,
      files.length && write ? button('', 'restore', 'history', 'Restore before this task', on.restore) : null,
      button('ghost', 'leave', 'check', 'Leave it as it is', on.leave),
    ),
  );
}

/** What restoring would do, file by file. Answers { over } with the files that were ticked, or null. unsaved: names of open files with changes not saved. */
export function restoreBox(preview, { unsaved = [] } = {}) {
  const { ready, edited, lost } = sorted(preview.files);
  const over = new Set();
  return modal(done => {
    const go = h('button', { type: 'button', class: 'btn primary', 'data-key': 'restore-go', onclick: () => done({ over: [...over] }) }, 'Restore');
    const can = () => (go.disabled = preview.write === false || !(ready.length + over.size));
    const tick = f =>
      h(
        'li',
        {},
        h(
          'label',
          { class: 'check-line' },
          h('input', {
            type: 'checkbox',
            'data-key': `over:${f.path}`,
            onchange: e => {
              if (e.target.checked) over.add(f.path);
              else over.delete(f.path);
              can();
            },
          }),
          h(
            'span',
            {},
            h('span', { class: 'ws-task-path', translate: 'no', text: f.path }),
            h('span', { class: 'check-sub', text: f.by === 'unsure' ? 'Changed while a command was cut off or after that. Atlas cannot tell which.' : 'Changed after Atlas worked on it.' }),
          ),
        ),
      );
    can();
    // The box begins at its title, and not on a tick that a press of Space would set.
    const title = h('h2', { id: 'dialog-title', tabindex: -1, text: 'Restore before this task?' });
    queueMicrotask(() => title.focus());
    return widen(
      h(
        'div',
        { class: 'ws-task-box' },
        title,
        preview.write === false ? h('p', { class: 'note', text: 'This workspace is look only. Allow changes first, then you can restore.' }) : null,
        ready.length ? part('These files go back', filesList(ready, willWords, 'These files go back')) : null,
        edited.length
          ? part(
              'Changed later, so they stay as they are',
              h('p', { class: 'ws-task-hint', text: 'Tick a file to restore it anyway. A copy of how it is now is kept first, under "Kept versions".' }),
              h('ul', { class: 'ws-task-ticks', 'aria-label': 'Changed later, so they stay as they are' }, edited.map(tick)),
            )
          : null,
        lost.length ? part('These cannot be restored', filesList(lost, f => f.why || 'No copy of it was kept', 'These cannot be restored')) : null,
        ready.length + edited.length + lost.length ? null : h('p', { text: 'There is nothing to restore. The files are as they were before this task.' }),
        commandWords(preview.commands).map(text => h('p', { class: 'ws-task-hint', text })),
        unsaved.length
          ? h('p', { class: 'ws-task-hint' }, 'Open with changes you have not saved: ', h('span', { translate: 'no', text: unsaved.join(', ') }), '. What you typed stays open and is not saved.')
          : null,
        h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', 'data-key': 'restore-not', onclick: () => done(null) }, 'Cancel'), go),
      ),
    );
  });
}

/** After a restore that leaves something to know. note: what may not be as it was, in the words of the core. */
const leftBox = (said, left, note) =>
  modal(done =>
    h(
      'div',
      { class: 'ws-task-box' },
      h('h2', { id: 'dialog-title', text: left.length ? 'Not every file was restored' : 'Look at this too' }),
      h('p', { text: said }),
      note ? h('p', { text: note }) : null,
      left.length ? h('ul', { class: 'ws-task-files' }, left.map(l => h('li', {}, nameOf(l), h('span', { class: 'ws-task-did', text: l.why })))) : null,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', autofocus: true, onclick: () => done(true) }, 'Close')),
    ),
  );

/**
 * The held tasks of the workspace on screen.
 * o: { live, here(), talk(id), waitFor(id, jobId), follow(jobId), answered(job), redraw(id), write(): may files be changed,
 *      model(): the one chosen under "Answered by", or '' when there is none,
 *      reload(): the workspaces and then the tasks are read again, reveal(): the column is opened when it is folded away,
 *      review(answer), unsaved(paths): names of open files, changed(paths): files on disk are others now }
 */
export function taskDesk(o) {
  document.head.append(h('link', { rel: 'stylesheet', href: 'ws-tasks.css' }));
  const el = h('div', { class: 'ws-tasks', hidden: true });
  // Where the column is folded away or far below, one line at the top says that something waits (ws-tasks.css says where).
  const notice = h(
    'div',
    { class: 'note ws-task-notice', role: 'status', hidden: true },
    icon('clock', 17),
    h('span', { class: 'grow', text: 'Work was cut off when Atlas was closed. It waits for you under "Ask Atlas".' }),
    h('button', { type: 'button', class: 'btn small', 'data-key': 'task-show', onclick: () => { o.reveal(); el.scrollIntoView({ block: 'start' }); el.querySelector('h3')?.focus({ preventScroll: true }); } }, 'Show it'),
  );
  let tasks = [];
  let old = [];
  let at = '';
  let key = '';
  let asked = 0;
  const waiting = new Map(); // tasks resumed here that wait for a yes about their model: task -> the workspace and what was asked
  const url = (id, end = '') => `/api/tasks/${encodeURIComponent(id)}${end}`;
  const inWs = id => `?workspaceId=${encodeURIComponent(id)}`;

  function draw() {
    const now = JSON.stringify([at, tasks, o.write()]);
    if (now === key) return;
    key = now;
    const focus = el.contains(document.activeElement) ? document.activeElement.dataset.key || 'title' : '';
    const top = el.scrollTop;
    el.hidden = notice.hidden = !tasks.length;
    swap(
      el,
      tasks.map(t =>
        taskCard(t, { resume: (b, other) => resume(t, b, other), review: () => o.review(t.id), restore: b => restore(t, b), leave: b => leave(t, b) }, { write: o.write() }),
      ),
    );
    el.scrollTop = top;
    // The button that was pressed may have gone with its card.
    if (focus) ([...el.querySelectorAll('[data-key]')].find(b => b.dataset.key === focus && !b.disabled) || el.querySelector('h3') || document.getElementById('ws-ask-q'))?.focus({ preventScroll: true });
  }

  /** The keyboard goes to what follows, when what was pressed is gone: the same button, else the next card, else the box. */
  function land(k) {
    const now = document.activeElement;
    if (now && now !== document.body && now.isConnected) return;
    const same = k && [...document.querySelectorAll('.ws-ask [data-key]')].find(b => b.dataset.key === k && !b.disabled);
    (same || el.querySelector('h3') || document.getElementById('ws-ask-q'))?.focus({ preventScroll: true });
  }

  /** An answer that this window still waits for, though Atlas was closed under it. */
  function rest(id, t) {
    const turn = o.talk(id)?.turns.find(x => x.jobId === t.id);
    if (!turn || turn.done || turn.flow) return;
    Object.assign(turn, { done: true, tool: null, toolKey: '', note: 'Atlas was closed before this was finished.' });
    if (o.talk(id).jobId === t.id) o.waitFor(id, null);
  }

  async function load(id) {
    const mine = ++asked;
    if (id !== at) {
      at = id;
      tasks = [];
      old = [];
      draw();
    }
    if (!id) return;
    const get = async path => {
      try {
        return (await api(path + inWs(id), { noPin: true })).tasks || [];
      } catch {
        return null; // Atlas does not answer right now: what is shown stays
      }
    };
    const [held, ended] = await Promise.all([get('/api/tasks'), get('/api/tasks/finished')]);
    if (mine !== asked || id !== o.here()) return;
    tasks = held || tasks;
    old = ended || old;
    for (const t of tasks) rest(id, t);
    if (held) for (const [task, w] of waiting) if (w.id === id) void allowed(task, w);
    draw();
    o.redraw(id);
  }
  o.live.on('tasks', e => {
    if (!e?.workspaceId || e.workspaceId === o.here()) void o.reload();
  });
  // Work in steps that could not go on after all is held again.
  o.live.on('flow', f => {
    if (f?.state === 'held' && f.workspaceId === o.here()) void load(o.here());
  });
  o.live.on('finished', j => {
    if (j.changes?.length) void load(o.here());
  });
  o.live.on('connection', up => {
    if (up && o.here()) void load(o.here());
  });

  /** The work goes on as an ordinary answer. Work in steps comes back by itself, with its own news (ws-flow.js). */
  async function resume(t, btn, other) {
    const id = at;
    if (o.talk(id)?.jobId) return void toast('Wait for the answer to finish first.', true);
    const brainId = other ? o.model() : '';
    if (other && !brainId) return void toast('Choose a model under "Answered by" first.', true);
    await act(btn, async () => {
      const out = await api(url(t.id, '/resume'), { method: 'POST', body: brainId ? { brainId } : {}, pinFor: 'go on with this task' });
      if (out.flowId) return;
      if (out.asking) waiting.set(t.id, { id, t });
      else begin(id, t, out.jobId, out.model);
    });
    // Also after a no: the card says why it did not go on.
    await load(o.here());
    land(btn.dataset.key);
  }
  function begin(id, t, jobId, model) {
    const talk = o.talk(id);
    if (!talk) return;
    let turn = talk.turns.find(x => x.jobId === jobId);
    if (!turn) talk.turns.push((turn = { question: t.goal, sent: t.goal }));
    Object.assign(turn, { jobId, text: '', done: false, error: '', note: '', brain: model || t.model || 'Atlas', plan: t.plan, bodyKey: '', startWords: '' });
    // While the question about the model stood open, something else may have been asked here.
    if (!talk.jobId || talk.jobId === jobId) {
      o.waitFor(id, jobId);
      if (o.here() === id) o.follow(jobId);
    }
    void catchUp(id, turn);
  }
  /** The question about the model has its answer: the work goes on, or it is held as before and its card says why. */
  async function allowed(task, w) {
    const now = tasks.find(x => x.id === task);
    if (now?.resuming) return;
    waiting.delete(task);
    if (now) return;
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(task)}`, { noPin: true });
      if (job.result === 'stopped') return; // it was left as it is, in another window
      begin(w.id, w.t, task, job.brainName);
      o.redraw(w.id);
    } catch {
      /* it is not there any more */
    }
  }
  /** What was written before this window knew of it, or an answer that ended at once. */
  async function catchUp(id, turn) {
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(turn.jobId)}`, { noPin: true });
      if (turn.done) return;
      if (job.result) return void o.answered(job);
      if ((job.text || '').length > turn.text.length) Object.assign(turn, { text: job.text, bodyKey: '' });
      if (job.plan) turn.plan = job.plan;
      o.redraw(id);
    } catch {
      /* its news still comes by itself */
    }
  }

  async function restore(t, btn) {
    const id = at;
    let preview;
    await act(btn, async () => (preview = await api(url(t.id, '/preview') + inWs(id))));
    if (!preview) return void load(o.here());
    const yes = await restoreBox(preview, { unsaved: o.unsaved((preview.files || []).map(f => f.path)) });
    if (!yes || id !== o.here()) return;
    const out = await act(btn, () => api(url(t.id, '/restore') + inWs(id), { method: 'POST', body: { over: yes.over }, pinFor: 'restore the files' }));
    if (!out) return void load(o.here());
    const held = tasks.some(x => x.id === t.id);
    o.changed();
    await load(id);
    const said = restoredWords(out, held && tasks.some(x => x.id === t.id));
    if (out.left?.length || out.note) await leftBox(said, out.left || [], out.note);
    else toast(said);
    land(btn ? btn.dataset.key : 'tasks-earlier');
  }

  async function leave(t, btn) {
    const yes = await confirmBox(
      'Leave it as it is?',
      ['The files stay as they are now. This task ends here, and Atlas cannot go on with it later.', 'What it changed can still be restored, under "Restore an earlier task".'],
      'Leave it as it is',
      false,
    );
    if (!yes) return;
    await act(btn, async () => {
      await api(url(t.id, '/leave'), { method: 'POST', body: {}, pinFor: 'end this task' });
    });
    await load(o.here());
    land(btn.dataset.key);
  }

  /** Tasks that ended, also before Atlas was closed. Of those only the time and the files are known: their words are not kept. */
  async function earlier() {
    const t = await modal(done =>
      h(
        'div',
        { class: 'ws-task-box' },
        h('h2', { id: 'dialog-title', text: 'Restore an earlier task' }),
        h('p', { text: 'Choose a task to put its files back to how they were before it. You see what would happen first.' }),
        h('p', { class: 'ws-task-hint', text: 'Atlas does not keep what you asked, so a task is shown by its time.' }),
        h(
          'ul',
          { class: 'ws-task-old' },
          old.map(x =>
            h(
              'li',
              {},
              h('span', { class: 'grow' }, h('strong', { text: when(x.at) }), h('span', { class: 'check-sub', text: `${plural(x.files, 'file')} changed${x.result === 'ok' ? '' : ', not finished'}` })),
              h('button', { type: 'button', class: 'btn small', 'data-key': `old-${x.id}`, 'aria-label': `Restore before this task, ${when(x.at)}`, onclick: () => done(x) }, label('history', 'Restore before this task', 15)),
            ),
          ),
        ),
      ),
    );
    if (t) await restore(t, null);
  }

  return {
    el,
    notice,
    load,
    draw,
    /** A quiet way to the finished tasks, or null when there are none. */
    link: () => (old.length && o.write() ? h('button', { type: 'button', class: 'linkish', 'data-key': 'tasks-earlier', onclick: earlier }, 'Restore an earlier task') : null),
  };
}
