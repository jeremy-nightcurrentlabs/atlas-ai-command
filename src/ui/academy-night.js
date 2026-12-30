import { evidence } from './evaluation.js';
import { h, num, when } from './util.js';
let hours = 2;
let goal = 'fullstack';
let custom = ['design','react','node','data'];

export function goalName(night, value) {
  if (Array.isArray(value)) return 'Custom · ' + value.map(id => night.topics[id]).join(' · ');
  return night.goals?.find(g => g.id === value)?.name ?? 'General coding';
}

function practiceResult(check, topics) {
  const general = ['Python','JavaScript','SQL','Algorithms'].map((name,i) =>
    name+' '+check.base[i]+' → '+check.adapter[i]);
  return [
    check.skills && note('Goal checks out of 4 · ' +
      check.skills.map(s=>topics[s.topic]+' '+s.base+' → '+s.adapter).join(' · ')),
    note('General checks out of 16 · '+general.join(' · ')),
  ];
}

function goalPicker({ goals, topics, run }, render) {
  if (!goals) return;
  const chosen = goal === 'custom' ? custom : goals.find(g => g.id === goal).topics;
  return h('div', {class:'academy-goal'},
    h('label', {}, run ? 'Goal for a new run' : 'Training goal',
      h('select', {'data-key':'training-goal', onchange:e => { goal = e.target.value; render(); }},
        [...goals,{id:'custom',name:'Custom'}].map(g =>
          h('option',{value:g.id,text:g.name,selected:goal===g.id})))),
    goal === 'custom' ? h('fieldset', {}, h('legend',{text:'Choose topics'}),
      Object.entries(topics).map(([id,name]) => h('label', {},
        h('input',{type:'checkbox','data-key':'topic-'+id,checked:custom.includes(id),
          onchange:e => {
            custom = e.target.checked ? [...custom,id] : custom.filter(t => t!==id);
            render();
          }}), name))) : chosen.length > 0 && note(chosen.map(id => topics[id]).join(' · ')),
    note(chosen.length ? 'Each round mixes 32 goal exercises with 32 general coding exercises.'
      : goal === 'custom' ? 'Pick at least one topic to start.' : '64 exercises in Python, JavaScript, SQL and algorithms.'));
}
const stages = {
  checking: 'Checking model and RTX',
  loading: 'Loading Qwen4',
  validation: 'Preparing validation examples',
  training: 'Preparing new exercises',
  fitting: 'Training and grading checkpoint',
  tuning: 'Tuning internal attention layers',
  probing: 'Checking code predictions',
  grading: 'Comparing against stock Qwen4',
  paused: 'Paused',
  done: 'Complete',
  failed: 'Interrupted',
  stopped: 'Stopped',
};
const note = (text) => h('p', { class: 'academy-note', text });
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const metric = (label, value) => h('div', {}, h('strong', { text: value }), h('span', { text: label }));
const verdict = (g) => (g.verdict === 'better' ? 'Adapter won' : g.verdict === 'worse' ? 'Base model won' : 'No clear difference');
export function nightCard(state, refresh, render, select) {
  const { busy, model, run: r, stopping, previous, details } = state.night;
  const locked = !state.available || ['paused', 'training'].includes(state.stage) || !!state.benchmark;
  const blocked = !state.devices.cuda || !model;
  const resumable = r && ['paused', 'failed'].includes(r.phase) && Date.now() < r.end;
  const button = (action, text, kind = '', disabled = false) =>
    h('button', {
      type: 'button',
      class: 'btn ' + kind,
      text,
      'data-key': 'night-' + action,
      disabled: disabled || stopping,
      onclick: () => refresh('night-' + action, state.night.goals ? {hours, goal:goal==='custom' ? custom : goal} : {hours}),
    });
  const grade = r?.grade;
  const baseline = previous.find((p) => p.grade && p.brainId === r?.brainId && (p.best?.sha256 ?? p.seed) === r?.seed)?.grade;
  const file = r?.best?.sha256 || r?.seed;
  const canFind = state.adapters.some((a) => a.sha256 === file);
  const limit = r?.phase === 'tuning' ? state.night.layerReplies : r?.phase === 'probing' ? state.night.probeReplies : r?.phase === 'validation' ? 32 : r?.phase === 'grading' ? state.night.gradingAnswers : 64;
  const progress = r && ['validation', 'training', 'probing', 'tuning', 'grading'].includes(r.phase);
  const start = h(
    'div',
    { class: 'night-start' },
    goalPicker(state.night, render),
    h(
      'div',
      { class: 'academy-modes', role: 'group', 'aria-label': 'Overnight time limit' },
      [2, 4, 8, 12].map((n) =>
        h('button', {
          type: 'button',
          class: 'btn',
          text: n + ' hours',
          'data-key': 'night-hours-' + n,
          'aria-pressed': String(hours === n),
          onclick: () => {
            hours = n;
            render();
          },
        }),
      ),
    ),
    button('start', r ? 'Start fresh night' : 'Start overnight training', 'primary', locked || blocked || (goal === 'custom' && !custom.length)),
    note('Up to ' + hours + ' hours · Starts fresh on RTX · Stops early if progress stalls'),
  );
  return h(
    'article',
    { class: 'panel academy-card academy-night' },
    h(
      'div',
      { class: 'academy-line' },
      h('p', { class: 'academy-label', text: 'Overnight training · local RTX' }),
      h('strong', {
        class: 'academy-stage',
        role: 'status',
        text: stopping ? 'Saving progress…' : r ? stages[r.phase] : blocked ? 'Setup needed' : 'Ready',
      }),
    ),
    h(
      'div',
      { class: 'night-overview' },
      h(
        'div',
        { class: 'night-intro' },
        h('h2', {
          text: busy
            ? 'Ends by ' + time(r.end)
            : r?.phase === 'paused' && resumable
              ? 'Resume by ' + time(r.end)
              : r
                ? 'Morning report'
                : 'Train Qwen4 on this PC',
        }),
        !r &&
          note(
            'Atlas saves the best version and tests it against the original. You decide whether to enable it.',
          ),
        r && h('strong',{text:goalName(state.night,r.goal)}),
        r && note((r.card || 'RTX') + ' · ' + r.name + ' · ' + when(r.started) + (r.ended ? ' – ' + time(r.ended) : '')),
        !r &&
          !busy &&
          !blocked &&
          !locked &&
          note('Leave Atlas running and the PC plugged in. You can lock Windows. The screen can turn off.'),
        !busy &&
          blocked &&
          note(
            !model
              ? 'Add the Qwen4 35B A3B Q4_K_M model to Brains first.'
              : 'The Academy Python runtime and local CUDA engine are required.',
          ),
        !busy &&
          locked &&
          note(!state.available ? 'Open the owner switch to begin.' : 'Finish or stop the other training or comparison first.'),
        busy && note('The final 30 minutes cover layer tuning and testing. Pausing keeps the original end time.'),
        r?.message && h('p', { class: r.phase === 'failed' ? 'academy-error' : 'academy-note', text: r.message }),
      ),
      !busy && start,
    ),
    r &&
      h(
        'div',
        { class: 'night-metrics' },
        metric('Exercises trained', num(r.examples)),
        metric('Rounds', num(r.rounds)),
        metric('Improvements kept', num(r.kept)),
        metric('Rolled back', num(r.rejected)),
        metric('Training tokens', num(r.tokens)),
      ),
    busy &&
      progress &&
      h(
        'div',
        {},
        note(stages[r.phase] + ' · ' + r.progress + ' / ' + limit),
        h('progress', { value: r.progress, max: limit, 'aria-label': stages[r.phase] }),
      ),
    r?.varied && h('details', {},
      h('summary', {text: 'Attention layers · ' + (r.tuning ? (r.tuning.kept ? 'Kept' : 'Original retained') :
        r.phase === 'tuning' ? 'Checking' : 'After practice')}),
      note('Atlas tests small changes inside three layers. It keeps them only if prediction loss improves on separate examples and no subject loses correct answers.'),
      r.tuning?.reason && note(r.tuning.reason),
      r.tuning?.after && note('Layer check · Correct out of 32 · ' +
        r.tuning.before.correct.reduce((a,b)=>a+b,0) + ' → ' + r.tuning.after.correct.reduce((a,b)=>a+b,0)),
      note('Extra exercises based on mistakes · ' + num(r.corrections ?? 0))),
    r?.finalCheckNote && note(r.finalCheckNote),
    r?.early && note('Finished practice early · ' + r.early),
    r?.checks && h('details', {'data-fold':'practice'},
      h('summary', {text: r.selected
        ? 'Practice checks · Selected at round ' + r.selected.score.round + ' · General ' + r.selected.score.adapter.reduce((a,b)=>a+b,0) + '/64'
        : 'Practice checks · First check after ' + (r.varied ? 10 : 20) + ' rounds'}),
      note('Every ' + (r.varied ? 10 : 20) + ' rounds, both models predict code results. Three checks without improvement end practice. Only the final coding test can qualify an adapter.'),
      r.mix && note('General exercises · ' + ['Python','JavaScript','SQL','Algorithms'].map((name,i) => name + ' ' + r.mix[i]).join(' · ')),
      r.topicMix && note('Goal exercises · ' + Object.entries(r.topicMix).map(([k,n])=>state.night.topics[k]+' '+n).join(' · ')),
      r.selected && [h('strong',{text:'Selected round · Original → adapter'}),
        practiceResult(r.selected.score,state.night.topics)],
      r.checks.slice().reverse().filter(c=>c.round!==r.selected?.score.round).map(c =>
        h('details',{},h('summary',{text:'Round '+c.round+' · Original → adapter'}),
          practiceResult(c,state.night.topics)))),
    r?.startLoss != null &&
      note(
        'Practice loss · Started at ' +
          r.startLoss.toFixed(4) +
          ' · Selected ' +
          r.bestLoss.toFixed(4) +
          ' · Last round ' +
          r.lastLoss.toFixed(4) +
          ' · Lower means better token prediction.',
      ),
    r?.curriculum === 2 && h('details', {},
      h('summary', {text: 'Subject checks · ' + num(r.protectedRounds) + ' rounds blocked'}),
      note('Each round checks eight examples per subject. A drop in exact predictions or a rise in loss above tolerance blocks that checkpoint.'),
      r.blocked?.length > 0 && note('Latest regression · ' + r.blocked.join(', ')),
      r.subjects && ['Python','JavaScript','SQL','Algorithms'].map((name,i) =>
        note(name + ' · Exact predictions out of 8 · Original ' + r.subjects.base[i].exact + ' → Saved ' + r.subjects.candidate[i].exact))),
    grade &&
      h(
        'div',
        { class: 'night-grade' },
        h('h3', {
          text: verdict(grade) + ' · Base ' + grade.stock + '/' + grade.tasks + ' · Adapter ' + grade.adapter + '/' + grade.tasks,
        }),
        r.selected && note('Graded the version checked at round '+r.selected.score.round+' of '+r.rounds+
          (r.tuning?.kept ? ' with layer tuning.' : '.')),
        baseline && note('The starting adapter previously scored ' + baseline.adapter + '/' + baseline.tasks + ' on this test.'),
        note(grade.gained+' gained · '+grade.lost+' lost · '+(grade.adapter>grade.stock?'+':'')+(grade.adapter-grade.stock)+' net solves out of '+grade.tasks+'.'),
        h('details', {}, h('summary', {text:'Score breakdown'}), evidence(grade.details ?? details,grade.tasks,grade.stockInvalid,grade.adapterInvalid)),
        note(
          (!grade.constrained || grade.tasks < 60) ? 'Earlier test format. Run the new coding test for this saved adapter.'
            : grade.verdict === 'better'
            ? 'Open the saved adapter to review activation at 100%.'
            : 'Keep the original model. Open the saved adapter for a separate logic check.',
        ),
      ),
    h(
      'div',
      { class: 'academy-actions' },
      busy && button('pause', 'Pause', '', r.phase === 'grading' && !!r.grade),
      busy &&
        r.phase !== 'grading' &&
        button('finish', r.phase === 'tuning' ? 'Skip to final test' : r.varied ? 'Finish practice and test' : 'Finish and grade now', 'primary', !r.rounds || !['training', 'fitting', 'validation', 'probing', 'tuning'].includes(r.phase)),
      busy && button('stop', 'Stop', 'danger-outline'),
      !busy && resumable && button('resume', 'Resume saved run', 'primary', blocked || locked),
      !busy &&
        r &&
        canFind &&
        (r.best || r.grade) &&
        h('button', { class: 'btn', type: 'button', 'data-key': 'night-review', text: 'Show saved adapter', onclick: () => select(file) }),
    ),
    previous.length > 0 &&
      h(
        'details',
        { class: 'tech' },
        h('summary', { text: 'Earlier nights' }),
        previous.map((row) =>
          note(
            when(row.started) + ' · ' + goalName(state.night,row.goal) +
              ' · ' +
              stages[row.phase] +
              ' · ' +
              num(row.examples) +
              ' exercises · ' +
              row.kept +
              ' kept' +
              (row.grade
                ? ' · Base ' + row.grade.stock + '/' + row.grade.tasks + ' · Adapter ' + row.grade.adapter + '/' + row.grade.tasks
                : ' · No final grade'),
          ),
        ),
      ),
  );
}
