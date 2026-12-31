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

const filesList = (files, line, words) => {
  const rows = files.map(f => h('li', {}, h('span', { class: 'ws-task-path', translate: 'no', text: f.path }), h('span', { class: 'ws-task-did', text: line(f) })));
  const list = l => h('ul', { class: 'ws-task-files', 'aria-label': words }, l);
  if (rows.length <= FEW + 1) return list(rows);
  return [
    list(rows.slice(0, FEW)),
    h('details', { class: 'ws-task-more' }, h('summary', { text: `See ${plural(rows.length - FEW, 'more file')}` }), list(rows.slice(FEW))),
  ];
};
const part = (title, ...inside) => h('section', { class: 'ws-task-part' }, h('h4', { text: title }), inside);

/** One held task. on: { resume, review, restore, leave }, each with the button that was pressed. */
export function taskCard(t, on, { write = true, modelGone = false } = {}) {
  const files = t.files || [];
  const since = t.since || [];
  const button = (cls, key, ico, words, run) =>
    h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': `task-${key}-${t.id}`, onclick: e => run(e.currentTarget) }, label(ico, words, 15));
  const title = `ws-task-${t.id}`;
  return h(
    'section',
    { class: 'ws-task', 'aria-labelledby': title },
    h('h3', { id: title }, icon('clock', 17), h('span', { text: 'This was not finished' })),
    h('p', { class: 'ws-task-lead', text: `Atlas was closed while it worked on this (${when(t.closedAt || t.startedAt)}). It goes on only when you say so.` }),
    h('p', { class: 'ws-task-goal', tabindex: String(t.goal || '').length > 300 ? 0 : null, text: t.goal || '' }),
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
    files.length ? null : h('p', { class: 'ws-task-hint', text: 'It had not changed any files yet.' }),
    t.trouble ? h('p', { class: 'note bad ws-task-trouble', text: t.trouble }) : null,
    h(
      'div',
      { class: 'ws-task-go' },
      t.trouble && !modelGone ? null : button('primary', 'resume', 'right', modelGone ? 'Resume with the model chosen above' : 'Resume', on.resume),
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
    return widen(
      h(
        'div',
        { class: 'ws-task-box' },
        h('h2', { id: 'dialog-title', text: 'Restore before this task?' }),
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
        preview.commands
          ? h('p', { class: 'ws-task-hint', text: 'A command ran in this task. What it did outside this folder, or in folders such as node_modules, Atlas does not know and does not restore.' })
          : null,
        unsaved.length
          ? h('p', { class: 'ws-task-hint' }, 'Open with changes you have not saved: ', h('span', { translate: 'no', text: unsaved.join(', ') }), '. What you typed stays open and is not saved.')
          : null,
        h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', 'data-key': 'restore-not', autofocus: true, onclick: () => done(null) }, 'Cancel'), go),
      ),
    );
  });
}

const leftBox = (said, left) =>
  modal(done =>
    h(
      'div',
      { class: 'ws-task-box' },
      h('h2', { id: 'dialog-title', text: 'Not every file was restored' }),
      h('p', { text: said }),
      h('ul', { class: 'ws-task-files' }, left.map(l => h('li', {}, h('span', { class: 'ws-task-path', translate: 'no', text: l.path }), h('span', { class: 'ws-task-did', text: l.why })))),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', autofocus: true, onclick: () => done(true) }, 'Close')),
    ),
  );

/**
 * The held tasks of the workspace on screen.
 * o: { live, here(), talk(id), waitFor(id, jobId), follow(jobId), answered(job), redraw(id), write(): may files be changed,
 *      model(): the one chosen under "Answered by", or '' when there is none; hasModel(name),
 *      review(answer), unsaved(paths): names of open files, changed(paths): files on disk are others now }
 */
export function taskDesk(o) {
  document.head.append(h('link', { rel: 'stylesheet', href: 'ws-tasks.css' }));
  const el = h('div', { class: 'ws-tasks', hidden: true });
  let tasks = [];
  let old = [];
  let at = '';
  let key = '';
  let asked = 0;
  const url = (id, end = '') => `/api/tasks/${encodeURIComponent(id)}${end}`;
  const inWs = id => `?workspaceId=${encodeURIComponent(id)}`;

  function draw() {
    const gone = t => !!t.trouble && !o.hasModel(t.model);
    const now = JSON.stringify([at, tasks, tasks.map(gone), o.write()]);
    if (now === key) return;
    key = now;
    const focus = el.contains(document.activeElement) ? document.activeElement.dataset.key : '';
    const top = el.scrollTop;
    el.hidden = !tasks.length;
    swap(
      el,
      tasks.map(t =>
        taskCard(t, { resume: b => resume(t, b), review: () => o.review(t.id), restore: b => restore(t, b), leave: b => leave(t, b) }, { write: o.write(), modelGone: gone(t) }),
      ),
    );
    el.scrollTop = top;
    // The button that was pressed may have gone with its card.
    if (focus) ([...el.querySelectorAll('[data-key]')].find(b => b.dataset.key === focus) || document.getElementById('ws-ask-q'))?.focus({ preventScroll: true });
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
    draw();
    o.redraw(id);
  }
  o.live.on('tasks', e => {
    if (!e?.workspaceId || e.workspaceId === o.here()) void load(o.here());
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
  async function resume(t, btn) {
    const id = at;
    if (o.talk(id)?.jobId) return void toast('Wait for the answer to finish first.', true);
    const brainId = t.trouble ? o.model() : '';
    if (t.trouble && !brainId) return void toast('Choose a model under "Answered by" first.', true);
    await act(btn, async () => {
      const out = await api(url(t.id, '/resume'), { method: 'POST', body: brainId ? { brainId } : {}, pinFor: 'go on with this task' });
      const talk = o.talk(id);
      if (!out.flowId && talk) {
        let turn = talk.turns.find(x => x.jobId === out.jobId);
        if (!turn) talk.turns.push((turn = { question: t.goal, sent: t.goal }));
        Object.assign(turn, { jobId: out.jobId, text: '', done: false, error: '', note: '', brain: t.model || 'Atlas', plan: t.plan, bodyKey: '', startWords: '' });
        o.waitFor(id, out.jobId);
        if (o.here() === id) o.follow(out.jobId);
        void catchUp(id, turn);
      }
      await load(o.here());
      o.redraw(id);
    });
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
    if (!preview) return false;
    const yes = await restoreBox(preview, { unsaved: o.unsaved((preview.files || []).map(f => f.path)) });
    if (!yes || id !== o.here()) return false;
    const out = await act(btn, () => api(url(t.id, '/restore') + inWs(id), { method: 'POST', body: { over: yes.over }, pinFor: 'restore the files' }));
    if (!out) return false;
    const held = tasks.some(x => x.id === t.id);
    o.changed();
    await load(id);
    const said = restoredWords(out, held && tasks.some(x => x.id === t.id));
    if (out.left?.length) await leftBox(said, out.left);
    else toast(said);
    return true;
  }

  async function leave(t, btn) {
    const id = at;
    const yes = await confirmBox(
      'Leave it as it is?',
      ['The files stay as they are now. This task ends here, and Atlas cannot go on with it later.', 'What it changed can still be restored, under "Restore an earlier task".'],
      'Leave it as it is',
      false,
    );
    if (!yes) return;
    await act(btn, async () => {
      await api(url(t.id, '/leave'), { method: 'POST', body: {}, pinFor: 'end this task' });
      await load(id);
    });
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
    load,
    draw,
    /** A quiet way to the finished tasks, or null when there are none. */
    link: () => (old.length && o.write() ? h('button', { type: 'button', class: 'linkish', 'data-key': 'tasks-earlier', onclick: earlier }, 'Restore an earlier task') : null),
  };
}
