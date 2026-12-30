import { api, h, swap, num, when, toast } from './util.js';
import { icon } from './icons.js';
import { library, help, libraryRows } from './academy-library.js';
import { nightCard } from './academy-night.js';

let selected = 'cpu';
const ui = {};
let page;
const devices = { cpu: 'CPU', rtx: 'RTX', hybrid: 'Hybrid' };
const duration = (ms) => (ms / 1000).toFixed(2) + ' s';
let root,
  timer,
  pending,
  round = 0,
  state;
const phase = { idle: 'Ready', training: 'Training', paused: 'Paused', stopped: 'Stopped', done: 'Complete', failed: 'Could not finish' };
const label = (text) => h('p', { class: 'academy-label', text });
const note = (text) => h('p', { class: 'academy-note', text });
const title = (text) => h('h2', { text });
const card = (...items) => h('article', { class: 'panel academy-card' }, items);
const metric = (n, text) => h('div', {}, h('strong', { text: num(n) }), h('span', { text }));
const error = (text) => h('p', { class: 'academy-error', role: 'alert', text });

function action(id, text, kind = '', disabled = false) {
  return h('button', { type: 'button', class: 'btn ' + kind, text, disabled, 'data-key': 'academy-' + id, onclick: () => refresh(id) });
}

function render(message) {
  const heading = h(
    'div',
    { class: 'page-head' },
    h('h1', { text: 'Training Academy' }),
    help('Training Academy', 'Train an add-on, compare it to the original model, then decide whether to use it. Your model stays unchanged until you approve a passing version.'),
  );
  if (!state) {
    swap(root, heading, message ? error(message) : note('Opening the local curriculum.'), message && action('', 'Try again'));
    return;
  }
  const { counts, total, families, stage, step, passes, history, examples, available, adapters, live, uses } = state;
  const active = stage === 'training',
    paused = stage === 'paused',
    busy = active || paused;
  const last = history[0];
  const sample = examples[round % examples.length];
  if (busy) selected = state.mode;
  const mode = h(
    'div',
    { class: 'academy-modes', role: 'group', 'aria-label': 'Training device' },
    Object.entries(devices).map(([id, text]) =>
      h('button', {
        type: 'button',
        text,
        class: 'btn',
        disabled: busy || (id !== 'cpu' && !state.devices.cuda),
        'data-key': 'academy-' + id,
        'aria-pressed': String(selected === id),
        onclick: () => {
          selected = id;
          render();
        },
      }),
    ),
  );
  const run = (task, text, kind = '') =>
    h('button', {
      type: 'button',
      text,
      class: 'btn ' + kind,
      'data-key': 'academy-' + (task === 'selector' ? 'start' : task),
      disabled: !available || !!state.benchmark || state.night.busy || (task !== 'selector' && !state.devices.adapter),
      onclick: () => refresh('start', task),
    });
  const controls = h(
    'div',
    { class: 'academy-actions' },
    busy
      ? [paused ? action('resume', 'Resume', 'primary', !available) : action('pause', 'Pause'), action('stop', 'Stop', 'danger-outline')]
      : [
          run('all', 'Train both'),
          run('selector', 'Train test helper'),
          run('adapter', 'Train adapter', 'primary'),
          state.devices.cuda && run('compare', 'Compare device speeds'),
        ],
  );
  const times = state.comparison;
  const comparison =
    times.length > 0 &&
    h(
      'div',
      { class: 'academy-timings' },
      ...['Device', 'Selector', 'Adapter', 'Total'].map((t) => h('strong', { text: t })),
      ...times.flatMap((r) =>
        [devices[r.mode], duration(r.selector), duration(r.adapter), duration(r.selector + r.adapter)].map((t) => h('span', { text: t })),
      ),
    );
  const current = state.phase === 'selector' ? 'CodeForge selector' : 'Qwen4 adapter';
  const session = card(
    h(
      'div',
      { class: 'academy-line' },
      label('Quick training'),
      h('strong', { role: 'status', class: 'academy-stage', text: phase[stage] }),
    ),
    title('Quick training device'),
    mode,
    note(
      {
        cpu: 'Uses the processor and leaves the graphics card free.',
        rtx: 'Uses NVIDIA CUDA for matrix operations. The CPU handles data and updates.',
        hybrid: 'Splits each matrix calculation between the RTX and CPU. Compare times below to find the fastest mode.',
      }[selected],
    ),
    !state.devices.cuda && note('RTX and Hybrid need the local Windows CUDA engine and Python runtime.'),
    !state.devices.adapter && note('Qwen4 training needs the verified CodeForge cache and Python with NumPy.'),
    help('Quick training', 'Train adapter adjusts Qwen4. Train test helper ranks inputs for Workspace. Train both runs them in order. Compare device speeds repeats both on CPU, RTX and Hybrid.'),
    stage !== 'idle' &&
      h(
        'div',
        { class: 'academy-line' },
        h('span', { text: current + ' · ' + devices[state.mode] }),
        h('strong', { text: step + ' / ' + passes }),
      ),
    stage !== 'idle' && h('progress', { max: passes, value: step, 'aria-label': current + ' progress' }),
    controls,
    state.benchmark && note('Finish or stop the test under Saved adapters first.'),
    comparison,
    !available && note('Open the owner switch to start or resume training.'),
    paused && note('Resume while Atlas is open. Stop discards the current stage.'),
    stage === 'failed' &&
      error(
        current +
          ' failed. Check the local training cache and runtime.' +
          (state.mode === 'cpu' ? '' : ' Check free GPU memory or retry on CPU.') +
          ' Completed results are kept.',
      ),
  );
  const selector = card(
    h(
      'div',
      { class: 'academy-line' },
      label('Workspace test helper'),
      last?.ms && label(devices[last.mode] + ' · ' + duration(last.ms)),
    ),
    title('Bugs exposed with one input'),
    last
      ? [
          h(
            'div',
            { class: 'academy-score' },
            h('strong', { text: num(last.score.hits) }),
            ' of ' + num(last.score.total) + ' test exercises',
          ),
          note(
            'Random choice would expose about ' +
              num(last.score.random) +
              '. Validation found ' +
              num(last.validation.hits) +
              ' of ' +
              num(last.validation.total) +
              '.',
          ),
          last.check &&
            note(
              'CodeForge check passed. Ranked input ' +
                last.check.foundAt +
                ' of ' +
                last.check.cases +
                ' exposed a duplicate-handling bug.',
            ),
        ]
      : note('Learn which input is most likely to reveal a bug in each exercise.'),
    h('hr'),
    label('Local Workspace · ' + (live ? 'On' : 'Off')),
    note('This switch lets local coding jobs rank test inputs. It does not activate the Qwen4 adapter.'),
    action(live ? 'disable' : 'enable', live ? 'Turn off test helper' : 'Enable test helper', '', !live && (!last || !available)),
    live && note(num(uses) + ' ranking requests since Atlas started.'),
  );
  const recent = [
    ...history.map((r) => ({ ...r, name: 'Selector', value: r.score.hits + ' / ' + r.score.total })),
    ...adapters.map((r) => ({ ...r, name: 'Qwen4', value: r.after.toFixed(4) })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  const past = card(
    label('This computer'),
    title('Recent runs'),
    !recent.length && note('Completed training times and scores will appear here.'),
    recent.map((row) =>
      h(
        'div',
        { class: 'academy-line academy-run' },
        h('div', {}, h('strong', { text: row.name + ' · ' + devices[row.mode] }), note(when(row.at))),
        h('span', { text: row.ms ? duration(row.ms) : '' }),
        h('strong', { text: row.value }),
      ),
    ),
    note('Selector scores count bugs found. Qwen4 scores show loss. Only Resume continues a saved run.'),
  );
  const sampleCard = card(
    label('Selector example ' + (round + 1) + ' of ' + examples.length),
    title(sample.title),
    note(sample.issue),
    h('pre', {
      text:
        'solve(' + sample.example.args.map((x) => JSON.stringify(x)).join(', ') + ')\nExpected ' + JSON.stringify(sample.example.expected),
    }),
    h('button', {
      type: 'button',
      class: 'btn',
      'data-key': 'academy-next',
      text: 'Next example',
      onclick: () => {
        round = (round + 1) % examples.length;
        render();
      },
    }),
  );
  const opened = new Set([...root.querySelectorAll('details[open]')].map(d => d.dataset.fold || d.querySelector('summary')?.textContent));
  const go = id => { page = id; render(); };
  const first = !state.night.run && !adapters.length && !state.managed?.adapters?.length;
  page ??= state.night.busy || first ? 'night' : 'library';
  const tabs = [['library', 'Saved adapters'], ['night', nightTitle()], ['quick','Quick training'], ['helper','Test helper']];
  function nightTitle() {
    return state.night.busy ? 'Overnight · Running' : state.night.run ? 'Overnight & report' : 'Overnight training';
  }
  const tabBar = h('div', { class: 'academy-tabs', role:'group', 'aria-label':'Academy sections' },
    tabs.map(([id, text]) => h('button', { type:'button', class:'btn', 'data-key':'academy-tab-'+id,
      'aria-pressed':String(page===id), text, onclick:()=>go(id) })));
  const showVersion = hash => {
    const row = libraryRows(state).find(r=>r.hash===hash);
    if (!row) return;
    ui.row = row.key;
    ui.model = undefined;
    ui.strength = 1;
    go('library');
    const item = root.querySelector('[data-id="'+CSS.escape(row.key)+'"]');
    if (item?.closest('details')) item.closest('details').open = true;
    item?.scrollIntoView({block:'nearest'});
  };
  const setup = [
    !state.available && 'Open the owner switch.',
    !state.night.model && 'Add Qwen4 35B A3B Q4_K_M in Brains.',
    !state.devices.cuda && 'Check Python, NumPy and the CUDA engine.',
  ].filter(Boolean);
  const stepCard = (title, description, action) => h('div', {},
    h('strong', {text:title}), h('p', {class:'academy-note',text:description}), action);
  const guide = h('details', {class:'panel academy-guide', 'data-fold':'guide',
    open:root.querySelector('[data-fold="guide"]')?.open ?? first},
    h('summary', {'data-key':'academy-guide',text:'Welcome to Training Academy! · How to get started'}),
    h('p', {text:'Practice coding with Qwen on this PC. Training saves an adapter, an optional add-on you can switch off.'}),
    h('div',{class:'academy-steps'},
      stepCard('1. Set up', setup.join(' ') || 'Qwen and training software detected. Use mixed memory for a 16 GB RTX.'),
      stepCard('2. Practice', (state.night.goals ? 'Try Full-stack developer for 2 hours.' : 'Try 2 hours first.') + ' Keep Atlas open and your PC awake.',
        page!=='night' && buttonLink(nightTitle(),'night')),
      stepCard('3. Review', 'Open your saved adapter. Set up testing if prompted. Choose Review & enable only after a win. Otherwise keep the original.',
        page!=='library' && buttonLink('Saved adapters','library'))));
  swap(root, heading, guide, tabBar, message && error(message),
    state.night.busy && page!=='night' && buttonLink('Overnight training in progress','night'),
    busy && page!=='quick' && buttonLink('Quick training · '+step+' / '+passes,'quick'),
    state.benchmark && page!=='library' && buttonLink('Testing · '+state.benchmark.done+' / '+state.benchmark.total,'library'),
    page==='library' && library(state, ui, ()=>render(), refresh),
    page==='library' && !adapters.length && !state.managed?.adapters.length && buttonLink('Start training','night'),
    page==='night' && nightCard(state,refresh,()=>render(),showVersion),
    page==='quick' && [session,h('details', {class:'panel'}, h('summary',{text:'Training history'}),past)],
    page==='helper' && [selector, h('details',{class:'panel'}, h('summary',{text:'Exercises and examples'}),
      h('div',{class:'academy-metrics'},h('div',{class:'academy-symbol'},icon('academy',32)),
        metric(total,'Exercises'),metric(families,'Task families'),metric(counts.train,'Training'),metric(counts.validation,'Validation'),metric(counts.test,'Test')),sampleCard)]);
  for (const d of root.querySelectorAll('details')) if (opened.has(d.dataset.fold || d.querySelector('summary')?.textContent)) d.open = true;
  function buttonLink(text,id) {
    return h('button',{class:'btn academy-jump',type:'button',text,onclick:()=>go(id)});
  }
}

async function refresh(action = '', task = 'selector') {
  // A click can supersede a status poll. Never send two control requests at once.
  if (root.hidden || document.hidden || (pending && (pending.action || !action))) return;
  const request = { action };
  pending = request;
  clearTimeout(timer);
  let message = '',
    next;
  try {
    if (['setup','test','activate','off'].includes(action)) {
      const path = action==='setup' ? 'codeforge' : action==='test' ? 'benchmarks' : action==='off' ? 'adapters/off' :
        'adapters/'+encodeURIComponent(task.id)+'/'+task.version+'/on';
      const body = action==='setup' ? {adapters:true,benchmarks:true} : action==='activate'
        ? {brainId:task.brainId,strength:task.strength,approve:true} : task;
      await api('/api/'+path,{method:'POST',body,pinFor:'Manage adapters'});
      if(action==='activate') toast('Enabled for the next model start.');
      if(action==='off') toast('Adapter turned off.');
      next=await api('/api/academy');
    } else if(action.startsWith('night-')){
      const command=action.slice(6);

      next=await api('/api/academy/night',{method:'POST',body:command==='start'?{action:command,...task}:{action:command},pinFor:'Overnight training'});
    } else if (action === 'show' || action === 'import') {
      next = await api('/api/academy/adapter', { method:'POST', body:{action,sha256:task},pinFor:'Training Academy' });
      if (action === 'import') {
        ui.row = next.adapters.find(a=>a.sha256===task)?.imported?.ref ?? task;
        toast('Ready to test. Your model is unchanged.');
      }
    } else next = await api(
      '/api/academy',
      action
        ? { method: 'POST', body: action === 'start' ? { action, task, mode: selected } : { action }, pinFor: 'Training Academy' }
        : {},
    );
  } catch (e) {
    message = e.message;
    if (action)
      try {
        next = await api('/api/academy');
      } catch {
        /* Keep the original error. */
      }
  }
  if (pending !== request) return;
  if (next) {
    if (!action && state?.managed && (next.stage==='training' || next.night.busy)) {
      next.managed = state.managed;
      next.tests = state.tests;
    } else {
      try {
        [next.managed,next.tests] = await Promise.all([api('/api/adapters'),api('/api/benchmarks')]);
      } catch(e) { message ||= e.message; }
    }
  }
  if (pending !== request) return;
  pending = undefined;
  const redraw = action || !next || JSON.stringify(state) !== JSON.stringify(next) || !root.querySelector('.academy-tabs');
  if (root.hidden || document.hidden) return;
  state = next;
  if (redraw) render(message);
  if (state) timer = setTimeout(() => refresh(), state.stage === 'training' ? 200 : state.night.busy || state.tests?.busy ? 1300 : 5000);
}

export function init(element, live) {
  root = element;
  live.on('connection', (online) => {
    if (online && !root.hidden) refresh();
  });
  live.on('state', (current) => {
    if (!root.hidden && state && state.available !== (current?.switch?.state === 'open')) refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !root.hidden) refresh();
  });
}
export function show() {
  if (!state) render();
  return refresh();
}
