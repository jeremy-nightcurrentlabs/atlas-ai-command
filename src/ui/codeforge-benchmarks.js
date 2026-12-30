import { evidence, diagnosticReport } from './evaluation.js';
import { api, h, swap, when, act } from './util.js';

export const ready = true;
let box,
  enabled,
  state,
  timer,
  request = 0,
  jump = false;
let selection = { strength: 1 };
const percent = (n) => Math.round(100 * n) + '%';
const note = (text) => h('p', { class: 'row-sub', text });
const button = (id, text, onclick, disabled = false, primary = false) =>
  h('button', {
    type: 'button',
    class: primary ? 'btn primary' : 'btn',
    'data-key': 'bench-' + id,
    text,
    disabled,
    onclick,
  });
const visible = () => box.offsetParent && !document.hidden;
const notify = (type, detail) => box.dispatchEvent(new CustomEvent(type, { bubbles: true, detail }));

export function init(el, live) {
  box = el;
  document.addEventListener('visibilitychange', () => {
    if (enabled && visible()) load();
  });
  live.on('state', (st) => {
    if (enabled && visible() && state && state.open !== (st.switch?.state === 'open')) load();
  });
}
export function refresh() {
  if (enabled && visible()) load();
}

// Preserve the exact saved version across navigation and switch changes.
export function prepare(ref, brainId, strength = 1) {
  selection = { ref, brainId, strength };
  jump = true;
  const fold = box?.closest('details');
  if (fold) fold.open = true;
  if (!enabled && box) document.getElementById('codeforge-on-benchmarks')?.focus();
  if (visible()) Promise.resolve(show(enabled)).then(focusPanel);
}

export function focusPanel() {
  if (!jump || !visible()) return;
  jump = false;
  const target = box.querySelector('[data-key=bench-start]:enabled') ||
    box.querySelector('select:enabled') || document.getElementById('codeforge-on-benchmarks');
  target.focus({ preventScroll: true });
  box.parentElement.scrollIntoView({ block: 'center' });
}

export function show(on) {
  if (on && !enabled && selection.ref) jump = true;
  enabled = on;
  if (on && jump && box.closest('details')) box.closest('details').open = true;
  if (on) return load();
  ++request;
  clearTimeout(timer);
  swap(box, selection.ref && note('Your adapter is selected. Turn on CodeForge Benchmarks above to continue.'));
}

async function load(body) {
  clearTimeout(timer);
  const mine = ++request;
  try {
    const next = await api('/api/benchmarks', body ? { method: 'POST', body, pinFor: 'CodeForge comparison' } : {});
    if (mine !== request || !enabled) return;
    const finished = next.current?.phase === 'done' && next.history[0]?.runId !== state?.history[0]?.runId;
    state = next;
    render();
    if (finished) notify('benchmark-complete');
    if (next.busy)
      timer = setTimeout(() => {
        if (visible()) load();
      }, 1200);
  } catch (e) {
    if (mine !== request) return;
    swap(
      box,
      h('p', { class: 'note bad', role: 'alert', text: e.message }),
      button('retry', 'Refresh', () => load()),
    );
  }
  if (body && visible()) box.parentElement.scrollIntoView({ block: 'center' });
}

const academy = () => h('a', { href: '#/academy', text: 'Training Academy' });
const help = (label, text) =>
  h('details', { class: 'tech' }, h('summary', { text: '?', 'aria-label': label, title: label }), note(text));

function field(id, title, items, value, change, placeholder) {
  const key = 'bench-' + id;
  return h(
    'div',
    { class: 'field' },
    h('label', { for: key, text: title }),
    h(
      'select',
      { id: key, 'data-key': key, disabled: !items.length, onchange: (e) => change(e.target.value) },
      value == null && h('option', { value: '', disabled: true, selected: true, text: placeholder }),
      items.map(([v, text]) => h('option', { value: v, selected: v === value, text })),
    ),
  );
}

function report(r) {
  const { stock, adapter } = r.setups,
    result = r.against.adapter;
  const win = result.verdict === 'better',
    down = result.verdict === 'worse';
  const caption = win ? 'Adapter performed better' : down ? 'Base model performed better' : 'No clear improvement';

  return h(
    'article',
    { class: 'bench-result' },
    h(
      'div',
      { class: 'row wrap' },
      h('strong', { class: 'pill ' + (win ? 'go' : down ? 'stop' : 'finish'), text: caption }),
      h('span', { class: 'row-sub', text: when(r.at) }),
    ),
    note(r.brainName + ' · ' + r.name + ' v' + r.ref.split('@')[1] + ' · ' + percent(r.strength)),
    h(
      'div',
      { class: 'bench-totals' },
      [stock, adapter].map((s, i) =>
        h('div', {}, h('span', { text: i ? 'With adapter' : 'Base model' }), h('strong', { text: s.solved + ' / ' + r.tasks })),
      ),
    ),
    note(result.gained + ' solved only with the adapter · ' + result.lost + ' solved only by the base model.'),
    evidence(r.details,r.tasks,stock.unreadable,adapter.unreadable),
    r.outdated ? note('Earlier test format. Run a new coding test before enabling.')
      : win
      ? button('review', 'Review activation', () => notify('benchmark-review', r), false, true)
      : note('This run did not qualify for activation. Leave the adapter off. Your model is unchanged.'),
  );
}

function render() {
  const { current: c, busy, options, history, open, tasks } = state;
  if (busy) {
    const status = c.phase === 'loading' ? 'Loading local model…' : c.phase === 'stopping' ? 'Stopping…' : c.diagnostic ? 'Checking logic' : 'Comparing answers';
    swap(
      box,
      h(
        'div',
        { role: 'status' },
        h('strong', { text: status + ' · ' + c.done + ' of ' + c.total + ' answers' }),
        h('progress', { max: c.total, value: c.done, 'aria-label': 'Answers graded' }),
        note(c.brainName + ' · ' + c.name + ' · ' + percent(c.strength)),
        note('You can leave this screen. Stopping discards this run.'),
      ),
      button('stop', 'Stop run', (e) => act(e.currentTarget, () => load({ action: 'stop' })), c.phase === 'stopping'),
    );
    return;
  }
  const message = c?.message && h('p', { class: c.phase === 'failed' ? 'note bad' : 'row-sub', role: 'status', text: c.message });
  if (!state.enabled || !options.length) {
    swap(
      box,
      message,
      note(
        !state.enabled
          ? 'Turn on CodeForge Adapters above to compare a saved version.'
          : 'Add an adapter and a matching local text model. Use the built-in engine with standard arguments.',
      ),
      academy(),
      button('retry', 'Refresh', () => load()),
    );
    return;
  }
  const compatible = selection.ref ? options.filter((m) => m.adapters.some((a) => a.id === selection.ref)) : options;
  if (!compatible.length) {
    swap(
      box,
      message,
      note('No local model matches this version. Check CodeForge Adapters.'),
      academy(),
      button('choose', 'Choose another adapter', () => {
        selection = { strength: 1 };
        render();
      }),
    );
    return;
  }
  const model = compatible.find((m) => m.id === selection.brainId) ||
    (compatible.length === 1 ? compatible[0] : undefined);
  selection.brainId = model?.id;
  if (model?.adapters.length === 1) selection.ref = model.adapters[0].id;
  const canRun = open && !!model && !!selection.ref;
  const pick = (changes) => {
    Object.assign(selection, changes);
    render();
  };
  const matches = (r) => model && selection.ref && r.ref === selection.ref && r.brainId === model.id && r.strength === selection.strength;
  const diagnostic = state.diagnostics?.find(matches);
  const recent = history.find(matches);
  swap(
    box,
    message,
    h(
      'div',
      { class: 'tune-own' },
      field(
        'brain',
        'Local model',
        (model ? options : compatible).map((m) => [m.id, m.name]),
        model?.id,
        (brainId) => pick({ brainId, ref: model ? undefined : selection.ref }),
        'Choose a model',
      ),
      field(
        'version',
        'Adapter version',
        model ? model.adapters.map((a) => [a.id, a.name + ' · v' + a.version]) : [],
        model && selection.ref,
        (ref) => pick({ ref }),
        model ? 'Choose a version' : 'Choose a model first',
      ),
      field(
        'strength',
        'Strength',
        state.strengths.map((n) => [n, percent(n)]),
        selection.strength,
        (n) => pick({ strength: Number(n) }),
      ),
    ),
    academy(),
    note('Compare ' + tasks + ' coding tasks with and without the adapter.'),
    help('How comparisons work', 'Both runs use the same prompts and answer limits on this PC. Your model settings stay unchanged.'),
    !open && note('Open the owner switch to start.'),
    h(
      'div',
      { class: 'row wrap' },
      button(
        'start',
        recent ? 'Run again' : 'Run comparison',
        (e) => act(e.currentTarget, () => load({ action: 'start', ...selection })),
        !canRun,
        true,
      ),
    ),
    note('Optional logic check · Up to 90 minutes. Only the standard comparison can qualify an adapter.'),
    help('How the logic check works', 'Both models get the same 512 cases across 32 problem types. Atlas enforces the reply format for 256 local replies.'),
    button('diagnose',diagnostic?'Run another logic check':'Run 512-case logic check',e=>act(e.currentTarget,()=>load({action:'diagnose',...selection})),!canRun),
    diagnostic && diagnosticReport(diagnostic),
    recent && c?.message && note('Previous completed result'),
    recent && report(recent),
    history.length > (recent ? 1 : 0) &&
      h('details', { class: 'tech' }, h('summary', { text: 'Other recent comparisons' }), history.filter((r) => r !== recent).map(report)),
  );
}
