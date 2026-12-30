// Temperatures: the card on the Dashboard, the box to set the levels, and the line that is on every screen while something
// is too warm or Atlas has paused itself. The core reads, judges and stops (src/core/heat.ts); this only shows it.
import { h, swap, api, modal, toast, conn } from './util.js';
import { icon } from './icons.js';

const NAMES = { gpu: 'Graphics card', cpu: 'Processor' };
const LOWER = { gpu: 'graphics card', cpu: 'processor' };
const WORDS = { ok: ['go', 'Fine'], warm: ['pause', 'Warm'], hot: ['stop', 'Too hot'] };
const FROM = 30, TO = 110;                       // the ends of the bar, in degrees
const MONITOR = 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases';
const at = c => Math.max(0, Math.min(100, (c - FROM) / (TO - FROM) * 100)) + '%';

let live, line, lineKey = '';
const put = { key: '' };                         // the warning the owner has put away, until it is over

export function init(l) {
  live = l;
  line = h('div', { id: 'heat-line', class: 'guards-line heat-line', role: 'status', hidden: true });
  document.getElementById('top-lines').prepend(line);
  live.on('state', renderLine);
}

/** What is wrong right now, the worst first, or null. */
export function trouble(v) {
  if (!v) return null;
  const t = v.tripped;
  if (t) {
    const now = v[t.which].c;
    return { key: 'tripped' + t.at, tone: 'stop', title: 'Atlas paused itself to cool down.',
      text: `The ${LOWER[t.which]} reached ${t.c} °C and your limit is ${t.limit} °C. Running work kept its place.${now === null ? '' : ` It is at ${now} °C now.`} Press Open on the Dashboard to carry on.` };
  }
  for (const [level, tone] of [['hot', 'stop'], ['warm', 'pause']]) for (const w of ['gpu', 'cpu']) {
    if (v[w].level !== level) continue;
    return level === 'warm'
      ? { key: w + level, tone, title: `The ${LOWER[w]} is warm: ${v[w].c} °C.`, text: v[w].auto ? `Atlas pauses its models at ${v[w].stop} °C.` : 'The automatic stop is off, so Atlas keeps running.' }
      : { key: w + level, tone, title: `The ${LOWER[w]} is too hot: ${v[w].c} °C.`, text: v.busy ? 'Atlas is pausing its models.' : 'Atlas is not running anything on this PC right now, so the heat comes from something else.' };
  }
  return null;
}

function renderLine(st) {
  const p = trouble(st?.heat);
  if (!p) put.key = '';
  const show = !!p && put.key !== p.key;
  const key = show ? JSON.stringify(p) : '';
  if (key === lineKey) return;
  lineKey = key;
  line.hidden = !show;
  if (!show) return;
  line.dataset.tone = p.tone;
  swap(line, icon('warn', 19),
    h('p', { class: 'guards-line-words' }, h('strong', { text: p.title }), ' ', p.text),
    h('div', { class: 'heat-line-acts' },
      h('a', { class: 'btn small heat-go', href: '#/', 'data-key': 'heat-go', text: 'Dashboard' }),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'heat-hide', onclick: () => { put.key = p.key; renderLine(live.state); }, text: 'Hide' })));
}

/** The panel on the Dashboard. */
export function renderPanel(el, v) {
  if (!v) return;
  const row = w => {
    const s = v[w], known = s.c !== null, [tone, word] = WORDS[s.level] || ['grey', s.resting ? 'Asleep' : w === 'gpu' && v.noCard ? 'None found' : 'No reading'];
    return h('li', { class: 'heat-row', 'data-level': s.level },
      h('div', { class: 'heat-top' },
        h('span', { class: 'strong', text: NAMES[w] }),
        h('span', { class: `pill ${tone}`, text: word }),
        h('span', { class: 'heat-num', text: known ? `${s.c} °C` : '--' })),
      known ? h('div', { class: 'heat-bar', 'aria-hidden': 'true' },
        h('span', { class: 'heat-fill', style: { width: at(s.c) } }),
        h('i', { class: 'heat-mark warn', style: { left: at(s.warn) } }),
        s.auto ? h('i', { class: 'heat-mark stop', style: { left: at(s.stop) } }) : null) : null,
      h('p', { class: 'row-sub', text: known ? `Warns at ${s.warn} °C. ${s.auto ? `Pauses the models at ${s.stop} °C.` : 'The automatic stop is off.'}` : missing(w, s, v) }),
      !known && !s.resting && (w === 'cpu' ? v.system === 'win32' : v.monitor)
        ? h('button', { type: 'button', class: 'btn small', 'data-key': 'heat-how' + (w === 'cpu' ? '' : '-card'), onclick: how }, icon('info', 15), h('span', { text: 'How to show it' })) : null);
  };
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Temperatures' }),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'heat-set', onclick: () => levels(live.state?.heat || v) }, icon('pencil', 15), h('span', { text: 'Set limits' }))),
    h('ul', { class: 'heat-rows' }, row('gpu'), row('cpu')));
}

function missing(w, s, v) {
  if (s.resting) return 'The graphics card is asleep, because it has nothing to do.';
  if (s.lost) return `It cannot be read just now.${s.auto ? ' The automatic stop cannot work until it can.' : ''}`;
  if (w === 'gpu' && v.noCard) return 'No graphics card was found, so models run on the processor.';
  if (w === 'gpu' && v.monitor) return 'This graphics card does not tell Atlas its temperature. A small free program can.';
  if (w === 'gpu') return 'This graphics card does not tell Atlas its temperature.';
  return v.system === 'win32' ? 'Windows does not tell Atlas how warm the processor is. A small free program can.' : 'This computer does not tell Atlas how warm the processor is.';
}

function how() {
  return modal(done => [
    h('h2', { id: 'dialog-title', text: 'Show more temperatures' }),
    h('p', { text: 'Windows tells how warm the processor is only to programs that run as administrator. Atlas does not, so it reads the number from Libre Hardware Monitor, a free, open-source program. That program also knows the temperature of many AMD and Intel graphics cards. It adds a driver to Windows, so install it only if you are happy with that.' }),
    h('ol', { class: 'heat-how' },
      h('li', {}, 'Download it from ', h('a', { href: MONITOR, target: '_blank', rel: 'noreferrer', text: 'its page on GitHub' }), ', unpack it and start it. Say yes when Windows asks.'),
      h('li', { text: 'If it offers to install the PawnIO driver, agree. Without it there is no processor temperature.' }),
      h('li', { text: 'Open Options, Remote Web Server, Interface / Port. Choose 127.0.0.1, so only this PC can read it. Leave the port at 8085.' }),
      h('li', { text: 'Choose Options, Remote Web Server, Run.' }),
      h('li', { text: 'To have it every day, also tick Run On Windows Startup and Start Minimized under Options.' })),
    h('p', { text: 'The temperature appears here within half a minute.' }),
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', onclick: () => done(true), text: 'Done' })),
  ], { calm: true });
}

export function levels(v) {
  return modal(done => {
    const error = h('p', { class: 'note bad', role: 'alert', hidden: true });
    const fields = {};
    const group = w => {
      const s = v[w];
      const n = (key, label) => { const i = h('input', { id: `heat-${w}-${key}`, type: 'number', min: v.lowest, max: v.highest, step: 1, required: true, value: s[key] }); return [i, h('div', { class: 'field' }, h('label', { for: i.id, text: label }), h('div', { class: 'heat-in' }, i, h('span', { text: '°C' })))]; };
      const [warn, warnEl] = n('warn', 'Warn me at'), [stop, stopEl] = n('stop', 'Pause the models at');
      const auto = h('input', { type: 'checkbox', id: `heat-${w}-auto`, checked: s.auto });
      const sync = () => { stop.disabled = !auto.checked; };
      auto.addEventListener('change', sync); sync();
      fields[w] = { warn, stop, auto };
      return h('fieldset', { class: 'heat-set' }, h('legend', { text: `${NAMES[w]}${s.c === null ? '' : `, ${s.c} °C now`}` }),
        h('label', { class: 'check-line', for: auto.id }, auto, h('span', { text: 'Pause the models automatically when it gets too hot' })),
        h('div', { class: 'heat-pair' }, warnEl, stopEl),
        s.c === null ? h('p', { class: 'hint', text: 'There is no reading now. These count as soon as there is one.' }) : null);
    };
    const save = h('button', { type: 'submit', class: 'btn primary', text: 'Save' });
    const form = h('form', { novalidate: true },
      h('h2', { id: 'dialog-title', text: 'Temperature limits' }),
      h('p', { text: 'Pausing frees the graphics card, and nothing starts again until you press Open. Then an answer goes on where it stopped, and a picture or video is made again from the start.' }),
      group('gpu'), group('cpu'), error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), save));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      error.hidden = true;
      if (!conn.online) { error.textContent = 'Atlas is not answering, so this cannot be saved right now.'; error.hidden = false; return; }
      const body = {};
      for (const [w, f] of Object.entries(fields)) body[w] = { warn: f.warn.valueAsNumber, auto: f.auto.checked, ...(f.auto.checked ? { stop: f.stop.valueAsNumber } : {}) };
      save.disabled = true; done.busy(true);
      try {
        const out = await api('/api/heat', { method: 'POST', body, pinFor: 'change the temperature limits' });
        if (live.state) { live.state.heat = out; live.emit('state', live.state); }
        done.busy(false); done(true); toast('Temperature limits saved.');
      } catch (err) { done.busy(false, err.message); error.textContent = err.message; error.hidden = false; save.disabled = false; }
    });
    return form;
  }, { calm: true });
}
