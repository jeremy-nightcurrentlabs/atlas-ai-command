// Ways of working in "Ask Atlas": a request that goes in steps. Atlas makes a plan, the person says yes, Atlas builds and checks.
//
// The core runs it (src/core/flows.ts) and tells every change with the event 'flow'. Here it is one turn of the conversation:
// its steps stand above the words, and the job of the step that is running is followed like any other answer. So questions,
// remarks, files, undo and votes work as they do elsewhere. A core that has no flows answers 404: then there are no ways to
// choose, and the column is a plain chat.
import { h, swap, api, act, toast } from './util.js';
import { icon } from './icons.js';
import { helperLines } from './answer-tools.js';
import { renderMarkdown } from './ws-markdown.js';
import { onlineMark } from './ws-team.js';

/** The ways. goal: what is asked when nothing is typed; without one, the person must say something. change: needs a folder that may be changed. */
export const WAYS = [
  { kind: 'build', ico: 'plus', name: 'Build something', sub: 'A page, a new part, a small app', hint: 'What do you want to build?', change: true },
  {
    kind: 'fix',
    ico: 'tools',
    name: 'Fix a problem',
    sub: 'Say what goes wrong',
    hint: 'What goes wrong, and what should happen instead?',
    change: true,
  },
  {
    kind: 'improve',
    ico: 'wand',
    name: 'Tidy the code',
    sub: 'Works the same, easier to change',
    hint: 'Which part? Leave this empty for the whole project.',
    goal: 'Tidy the code of this project. It must keep working the same.',
    change: true,
  },
  {
    kind: 'tests',
    ico: 'safety',
    name: 'Write tests',
    sub: 'Small checks that it still works',
    hint: 'For which part? Leave this empty for the most important ones.',
    goal: 'Write tests for the most important parts of this project.',
    change: true,
  },
  {
    kind: 'review',
    ico: 'eye',
    name: 'Review my changes',
    sub: 'What is new, and what looks wrong',
    hint: 'Anything special to look at? You can leave this empty.',
    goal: 'Review the changes I made in this project.',
  },
  {
    kind: 'explain',
    ico: 'info',
    name: 'Explain this project',
    sub: 'What it does and where things are',
    hint: 'Anything special you want to know? You can leave this empty.',
    goal: 'Explain this project to me.',
  },
];
export const wayOf = kind => WAYS.find(w => w.kind === kind) || null;
export const waysFor = write => WAYS.filter(w => write || !w.change);
/** What happens after Start, said beside the way that was chosen. */
export const wayWords = w => (w.change ? 'Atlas plans first. You say when it starts. Something small it does at once.' : 'Atlas only looks. Nothing is changed.');

const ENDED = new Set(['done', 'failed', 'stopped']);
export const isEnded = flow => ENDED.has(flow?.state);
/** Nothing goes on, and it has not ended: the plan waits for a yes, or Atlas was closed in the middle and the work is held (ws-tasks.js). */
export const isResting = flow => flow?.state === 'waiting' || flow?.state === 'held';

/** The list of flows in an answer of the core, and one flow in it. */
export const flowList = out => (Array.isArray(out) ? out : out?.flows || []).filter(f => f && f.id);
export const oneFlow = out => (out?.flow?.id ? out.flow : out?.id ? out : null);

/** The step that is going on and the job behind it. Checking is part of the building job, so it follows that one. */
export function stepNow(flow) {
  const steps = flow?.steps || [];
  const step = steps.find(s => s.state === 'running') || steps.find(s => s.state === 'waiting') || null;
  const jobId = step?.jobId || (step?.id === 'check' ? steps.find(s => s.id === 'build')?.jobId : '') || '';
  return { step, jobId };
}
/** The job whose words are the answer of the flow: the building or looking one. The plan is not an answer. */
export const answerJob = flow => (flow?.steps || []).find(s => (s.id === 'build' || s.id === 'look') && s.jobId)?.jobId || '';
export const isPlanJob = (flow, jobId) => !!jobId && (flow?.steps || []).some(s => s.id === 'plan' && s.jobId === jobId);

/** A short yes typed in the box counts as "Go ahead". Anything longer is a wish for the plan. */
export const saysGo = words => /^(yes|yes please|ok|okay|go|go ahead|do it|start|good|fine)[.!\s]*$/i.test(words.trim());

/** Which helpers stand under which step. */
export const helpersOf = (id, helpers) =>
  (helpers || []).filter(p => (id === 'check') === (p.role === 'checker' || p.role === 'tester') && (id === 'check' || id === 'build'));

const STATE = {
  running: 'Working on it',
  asking: 'Waiting for your yes',
  waiting: 'Waiting for you',
  done: 'Done',
  failed: 'Did not work',
  skipped: 'Not needed',
  stopped: 'Stopped',
  held: 'Cut off',
};
const SIGN = { waiting: 'hand', held: 'clock', done: 'check', failed: 'cross', stopped: 'cross' };

/** Once it is all done: does the step itself say all there is to say about this helper? What went out by another model, and what was found wrong, stays. */
const toldAlready = (p, step) => p.state === 'done' && p.found !== 'problems' && (!p.online || p.model === step.model);

/** A checker that found nothing wrong: the report under the answer says so. One on the internet stays named. */
export const checkTold = p => p.role === 'checker' && toldAlready(p, {});

/** The steps with their state, their model and who helps. companyOf(name): the company behind an online model. planOpen: { open }. reported: the report under the answer says how the check stands. asking: a question about what Atlas may do is open. */
export function stepsView(flow, helpers, { companyOf = () => '', planOpen = {}, reported = false, asking = false } = {}) {
  const steps = (flow.steps || []).filter(s => s.state !== 'skipped' || s.note);
  // The core skips what was stopped too, and says why in its note. A plan that was not needed comes before it.
  const last = flow.state === 'stopped' ? steps.findLast(s => s.state === 'skipped') : null;
  return h(
    'ol',
    { class: 'ws-steps', 'aria-label': 'The steps of this work' },
    steps.map(s => {
      // A flow that was stopped keeps its open step: said as it is.
      const asks = s.state === 'running' && s.id !== 'check' && !s.jobId && !!s.note; // Atlas wants to know first which model may do it
      const state = flow.state === 'held' && s.state === 'running' ? 'held' : asks && !isEnded(flow) ? 'waiting' : s === last || (isEnded(flow) && (s.state === 'running' || s.state === 'waiting')) ? 'stopped' : s.state;
      const team = helpersOf(s.id, helpers).filter(p => flow.state !== 'done' || !toldAlready(p, s));
      // While somebody checks, the line of that helper says who it is and what it does.
      const told = s.id === 'check' && state === 'running' && team.some(p => p.model === s.model);
      const plan =
        s.id === 'plan' && flow.plan && state === 'done'
          ? h(
              'details',
              { class: 'ws-step-plan', open: !!planOpen.open, ontoggle: e => (planOpen.open = e.currentTarget.open) },
              h('summary', { 'data-key': `flow-plan-${flow.id}`, text: 'See the plan' }),
              renderMarkdown(planWords(flow.plan)).el,
            )
          : null;
      return h(
        'li',
        { class: `ws-step ${state}`, 'data-step': s.id },
        h('span', { class: 'ws-step-sign', 'aria-hidden': 'true' }, SIGN[state] ? icon(SIGN[state], 14) : null),
        h(
          'div',
          { class: 'ws-step-body' },
          h(
            'div',
            { class: 'ws-step-head' },
            h('strong', { text: s.title || s.id }),
            h('span', { class: 'ws-step-state', text: STATE[state === 'running' && asking ? 'asking' : state] || (state === 'todo' && !isEnded(flow) ? 'Later' : '') }),
          ),
          s.model && !told
            ? h(
                'div',
                { class: 'ws-step-model' },
                h('span', { translate: 'no', text: s.model }),
                s.online ? onlineMark(companyOf(s.model)) : null,
              )
            : null,
          s.note && !told && !(reported && s.id === 'check') && s.note !== 'Stopped.' ? h('p', { class: 'ws-step-note', text: s.note.replace(/^Stopped\. /, '') }) : null,
          helperLines(team, companyOf),
          plan,
        ),
      );
    }),
  );
}

/** A plan as it is shown. Its parts ("Steps:", "Files:") begin a line of their own, also where the model left no empty line before them. */
export const planWords = plan => plan.replaceAll(/^(\p{L}[^:\n]{1,40}:)(?=\s|$)/gmu, '\n**$1**');

/**
 * The plan that waits for a yes. ui keeps what the person is doing with it: { edit, draft }, so nothing typed is lost when
 * the conversation is drawn again. on: { go(plan, button), stop(button), redraw() }.
 */
export function planCard(flow, ui, on) {
  const first = flow.plan || '';
  if (ui.edit && !ui.box) {
    ui.box = h('textarea', {
      class: 'ws-plan-text',
      'data-key': 'flow-plan-text',
      'aria-label': 'The plan. You can change the words.',
      rows: Math.min(18, Math.max(6, first.split('\n').length + 2)),
      value: ui.draft ?? first,
      oninput: e => (ui.draft = e.target.value),
    });
  }
  const go = h(
    'button',
    { type: 'button', class: 'btn small primary', 'data-key': 'flow-go', disabled: !!ui.busy },
    icon('check', 15),
    h('span', { text: ui.edit ? 'Go ahead with this' : 'Go ahead' }),
  );
  go.addEventListener('click', () => {
    const words = (ui.edit ? ui.box.value : first).trim();
    if (!words && ui.edit) return toast('The plan is empty. Write what Atlas should do, or go back to its own plan.', true);
    on.go(ui.edit && words !== first.trim() ? words : undefined, go);
  });
  const change = h(
    'button',
    {
      type: 'button',
      class: 'btn small',
      'data-key': 'flow-change',
      disabled: !!ui.busy,
      onclick: () => {
        ui.edit = !ui.edit;
        ui.draft = undefined;
        ui.box = null;
        on.redraw();
        ui.box?.focus();
      },
    },
    ui.edit ? 'Cancel' : 'Change the plan',
  );
  const stop = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'flow-stop', disabled: !!ui.busy }, 'Stop');
  stop.addEventListener('click', () => on.stop(stop));
  return h(
    'div',
    { class: 'ws-plan-card', role: 'group', 'aria-label': 'The plan, waiting for your answer' },
    h('p', { class: 'ws-plan-title', text: ui.edit ? 'Change the words as you like' : 'This is the plan. Shall Atlas start?' }),
    ui.edit ? ui.box : h('div', { class: 'ws-plan-words' }, renderMarkdown(planWords(first) || 'Atlas has written no plan. Say below what it should do.').el),
    h('div', { class: 'ws-plan-go' }, go, change, stop),
  );
}

/** The ways as a short list to start from, while nothing has been asked yet. */
export function waysList(write, pick) {
  return h(
    'div',
    { class: 'ws-way-list', role: 'group', 'aria-label': 'What do you want to do?' },
    waysFor(write).map(w =>
      h(
        'button',
        { type: 'button', class: 'ws-way', 'data-key': `way-${w.kind}`, onclick: () => pick(w.kind) },
        icon(w.ico, 18),
        h('span', {}, h('strong', { text: w.name }), h('span', { class: 'ws-way-sub', text: w.sub })),
      ),
    ),
  );
}

/** The same ways as one quiet row over the box, once there is a conversation. A narrow column shows two, and the rest behind "More". */
export function waysRow(write, ui, pick, redraw) {
  const list = waysFor(write);
  const more = list.length > 2;
  return h(
    'div',
    { class: `ws-ways${ui.more ? ' open' : ''}`, role: 'group', 'aria-label': 'Ways of working' },
    list.map((w, i) =>
      h('button', {
        type: 'button',
        class: `btn small${i > 1 ? ' is-more' : ''}`,
        'data-key': `way-${w.kind}`,
        title: w.sub,
        onclick: () => pick(w.kind),
        text: w.name,
      }),
    ),
    more
      ? h('button', {
          type: 'button',
          class: 'btn small ghost ws-ways-more',
          'data-key': 'way-more',
          'aria-expanded': String(!!ui.more),
          onclick: () => {
            ui.more = !ui.more;
            redraw();
          },
          text: ui.more ? 'Less' : 'More',
        })
      : null,
  );
}

/** The way that was chosen, with a cross to let go of it. */
export function wayChosen(kind, off) {
  const w = wayOf(kind);
  if (!w) return null;
  return h(
    'div',
    { class: 'ws-way-on', role: 'status' },
    icon(w.ico, 17),
    h('span', { class: 'grow' }, h('strong', { text: w.name }), ` ${wayWords(w)}`),
    h(
      'button',
      { type: 'button', class: 'ws-point-off', 'data-key': 'way-off', 'aria-label': `Not "${w.name}" after all`, title: 'Just ask a question', onclick: off },
      icon('cross', 13),
    ),
  );
}

/**
 * Follows the flows of every conversation on this screen.
 * o: { live, here(): the workspace on screen, talk(id): its conversation { turns, jobId } or undefined, waitFor(id, jobId),
 *      answered(job): an answer has ended, redraw(id), follow(jobId), newTurn(flow), fresh(id): older flows are not brought back }
 */
export function flowDesk(o) {
  document.head.append(h('link', { rel: 'stylesheet', href: 'ws-flow.css' }));
  let on = false; // does this core have flows?
  const url = (id, end = '') => `/api/flows/${encodeURIComponent(id)}${end}`;
  // was: a turn of a kept conversation that was this work.
  const turnOf = (talk, flow) => talk.turns.find(t => (t.flow?.id || t.was) === flow.id);
  const uiOf = turn => (turn.flowUi ||= {});
  /** Does a question about what Atlas may do hold this work up? */
  const asking = turn => !!turn.jobId && (o.live.state?.approvals || []).some(a => (a.root || a.jobId) === turn.jobId);

  /** The job of a step starts, or was found running: from now on its words are the words of this turn. */
  async function take(turn, wsId, jobId) {
    const building = !isPlanJob(turn.flow, jobId);
    Object.assign(turn, { jobId, text: '', done: false, error: '', tool: null, toolKey: '', bodyKey: '', startWords: '' });
    if (building) Object.assign(turn, { used: [], helpers: undefined, teamKey: '' });
    o.waitFor(wsId, jobId);
    if (o.here() === wsId) o.follow(jobId);
    await catchUp(turn, jobId);
  }
  /** What was written, or ended, before this screen knew of the job. */
  async function catchUp(turn, jobId) {
    let job = null;
    try {
      job = await api(`/api/jobs/${encodeURIComponent(jobId)}`, { noPin: true });
    } catch {
      /* the job is gone, for example because Atlas was closed since */
    }
    if (turn.jobId !== jobId || turn.done) return;
    if (!job) {
      if (!isEnded(turn.flow)) return;
      turn.done = true;
      turn.text = turn.flow.answer || turn.text;
      if (turn.flow.state === 'done' && !turn.text) turn.note = 'Atlas was closed since, so the words of this answer are gone. Your files are as it left them.';
      o.redraw(turn.flow.workspaceId);
    } else if (job.result) {
      // A job is emptied a few minutes after it ends. The flow keeps the words.
      if (!isPlanJob(turn.flow, jobId)) o.answered({ ...job, text: job.text || turn.flow.answer });
    } else if ((job.text || '').length > turn.text.length) {
      turn.text = job.text;
      turn.bodyKey = '';
      o.redraw(turn.flow.workspaceId);
    }
  }

  function apply(turn, flow) {
    const id = flow.workspaceId;
    const talk = o.talk(id);
    if (!talk) return;
    const was = turn.flow;
    turn.flow = flow;
    turn.flowAt = Date.now();
    const ui = uiOf(turn);
    if (was?.state !== flow.state || was?.plan !== flow.plan) Object.assign(ui, { busy: '', edit: false, draft: undefined, box: null });
    const { jobId } = stepNow(flow);
    // Only this turn's own wait is ended or changed: another answer may be going on in the same conversation.
    const mine = talk.jobId === turn.jobId || (talk.jobId === 'starting' && talk.turns.at(-1) === turn);
    if (flow.state === 'running') {
      if (jobId && jobId !== turn.jobId) void take(turn, id, jobId);
      else if (!turn.done && (!jobId || ui.over === jobId) && (mine || !talk.jobId)) o.waitFor(id, 'starting');
    } else {
      if (mine && talk.jobId) o.waitFor(id, null);
      turn.tool = null;
      turn.toolKey = '';
      if (flow.state === 'waiting') turn.text = '';
      // Held: the card over the conversation has the buttons. Its job is followed again when the work is resumed.
      else if (flow.state === 'held') Object.assign(turn, { text: '', jobId: null, done: false });
      else if (!turn.done) {
        const last = answerJob(flow);
        if (last && last !== turn.jobId) turn.jobId = last;
        if (last) void catchUp(turn, last);
        // Ended without an answer. The step says why; when it does not, the job itself did.
        else Object.assign(turn, { done: true, text: '', error: flow.state === 'failed' && !flow.steps.some(s => s.note) ? ui.why || '' : '' });
      }
    }
    o.redraw(id);
    if (was?.state === 'running' && flow.state !== 'running') o.told?.(id, flow.state);
  }

  o.live.on('flow', flow => {
    const talk = flow?.id && o.talk(flow.workspaceId);
    if (!talk) return; // that workspace was not opened here yet: its flows are asked for when it is
    on = true;
    let turn = turnOf(talk, flow) || talk.turns.find(t => t.starts && t.starts.kind === flow.kind && t.starts.goal === flow.goal);
    if (!turn) talk.turns.push((turn = o.newTurn(flow))); // started in another window
    turn.starts = null;
    apply(turn, flow);
  });
  // News that was missed while Atlas did not answer.
  o.live.on('connection', up => {
    if (up && on && o.here()) void desk.load(o.here());
  });

  const desk = {
    ready: () => on,
    /** The flows of a workspace, when it comes on the screen: what goes on there is taken up again. */
    async load(id) {
      const asked = Date.now();
      let list;
      try {
        list = flowList(await api(`/api/flows?workspaceId=${encodeURIComponent(id)}`, { noPin: true }));
        on = true;
      } catch (e) {
        if (e.status === 404) on = false;
        if (id === o.here()) o.redraw(id);
        return;
      }
      const talk = o.talk(id);
      if (!talk) return;
      const at = f => Number(new Date(f.createdAt)) || 0;
      const recent = list.sort((a, b) => at(a) - at(b)).slice(-5);
      for (const flow of recent) {
        let turn = turnOf(talk, flow);
        if (turn && turn.flowAt >= asked) continue; // told by an event meanwhile, which is newer
        if (!turn) {
          if (flow.state === 'held') continue; // the card tells of it, and it becomes a turn when it goes on
          if (at(flow) <= o.fresh(id) || talk.turns.some(t => t.starts)) continue;
          turn = o.newTurn(flow);
          const next = talk.turns.findIndex(t => t.flow && at(t.flow) > at(flow));
          if (next < 0) talk.turns.push(turn);
          else talk.turns.splice(next, 0, turn);
        }
        apply(turn, flow);
      }
      o.redraw(id);
    },
    /** Starts one for a turn that is on the screen already. Throws the core's words when it is refused. */
    async start(turn, body) {
      turn.starts = { kind: body.kind, goal: body.goal };
      let flow;
      try {
        flow = oneFlow(await api('/api/flows', { method: 'POST', body, pinFor: 'start this work' }));
      } catch (e) {
        turn.starts = null;
        throw e;
      }
      // The news of it may have come first, and may be further along.
      if (turn.flow || !flow) return;
      turn.starts = null;
      apply(turn, flow);
    },
    /** The plan job is over. What comes of it is told by the flow. True when that was it. */
    planEnded(turn, job) {
      if (!turn.flow || !isPlanJob(turn.flow, job.id)) return false;
      Object.assign(uiOf(turn), { over: job.id, why: job.result === 'failed' ? job.detail || '' : '' });
      turn.tool = null;
      return true;
    },
    /** The newest turn of a conversation whose plan waits for a yes. */
    waiting: talk => (talk.jobId ? null : talk.turns.findLast(t => t.flow?.state === 'waiting') || null),
    running: talk => (talk.jobId ? talk.turns.findLast(t => t.flow?.state === 'running') || null : null),
    async tell(turn, end, body, button) {
      const ui = uiOf(turn);
      if (ui.busy) return false;
      if (end !== '/stop' && o.talk(turn.flow.workspaceId)?.jobId) {
        toast('Wait for the answer to finish first.', true);
        return false;
      }
      ui.busy = end;
      const ok = await act(button, async () => {
        await api(url(turn.flow.id, end), { method: 'POST', body, pinFor: end === '/stop' ? 'stop this work' : 'go on with this work' });
        return true;
      });
      ui.busy = '';
      o.redraw(turn.flow.workspaceId);
      // The button that was pressed went with the plan: the keyboard goes to the box.
      if (ok && document.activeElement === document.body) document.getElementById('ws-ask-q')?.focus({ preventScroll: true });
      return !!ok;
    },
    go: (turn, plan, button) => desk.tell(turn, '/go', plan ? { plan } : {}, button),
    again: (turn, say, aloud = false) => desk.tell(turn, '/again', { say, ...(aloud ? { live: true } : {}) }),
    stop: (turn, button) => desk.tell(turn, '/stop', {}, button),
    /** Draws the steps of a turn, and its plan while that waits for an answer. */
    draw(turn, companyOf, retry) {
      const { flow } = turn;
      const ui = uiOf(turn);
      if (!flow) return;
      const steps = JSON.stringify([flow, turn.helpers || [], !!turn.report, asking(turn)]);
      if (ui.stepsKey !== steps) {
        ui.stepsKey = steps;
        ui.steps ||= h('div');
        ui.planOpen ||= {};
        swap(ui.steps, stepsView(flow, turn.helpers, { companyOf, planOpen: ui.planOpen, reported: !!turn.report && isEnded(flow), asking: asking(turn) }));
      }
      const plan = JSON.stringify([flow.state, flow.plan, !!ui.edit, ui.busy || '']);
      if (ui.planKey !== plan) {
        ui.planKey = plan;
        ui.plan ||= h('div');
        swap(
          ui.plan,
          flow.state === 'waiting'
            ? planCard(flow, ui, {
                go: (words, b) => desk.go(turn, words, b),
                stop: b => desk.stop(turn, b),
                redraw: () => o.redraw(flow.workspaceId),
              })
            : flow.state === 'failed' || flow.state === 'stopped'
              ? h('button', { type: 'button', class: 'btn small', 'data-key': 'flow-retry', onclick: retry }, icon('refresh', 15), h('span', { text: 'Try again' }))
              : null,
        );
      }
      if (ui.steps.parentNode !== turn.flowEl) swap(turn.flowEl, ui.steps, ui.plan);
    },
  };
  return desk;
}
