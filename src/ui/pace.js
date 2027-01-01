// The line under a chat window that says how fast the brain is writing, in tokens a second. The figures are only in the Detailed view.
// The core measures (src/core/pace.ts); this only shows it.
import { h, swap, num, dur, TOKENS_HINT } from './util.js';

/** 7.4, 38, 120: a decimal only where it says something. */
const speed = n => (n < 10 ? n.toFixed(1) : num(n));
const HINT = `${TOKENS_HINT} The more a second, the faster the answer appears. Waiting, starting the AI model and reading your question are not counted.`;
const ABOUT = ' This brain does not count along, so the figure is Atlas\'s own count of what arrives.';

/** live: the news from the core. The line follows one answer at a time. */
export function paceLine(live) {
  let jobId = '', shown = false, pace = null, job = null, ended = '';
  const word = h('span', { class: 'pace-word' }), fig = h('span', { class: 'pace-fig detail-only' }), more = h('span', { class: 'pace-more' });
  // Not read out loud by itself: it changes twice a second.
  const el = h('div', { class: 'pace', role: 'group', 'aria-label': 'Speed of the answer', hidden: true }, word, fig, more);

  function parts() {
    const p = pace;
    if (ended) {
      if (!p?.tokens) return ['', null, []];
      return [ended === 'stopped' ? 'Until it was stopped' : ended === 'failed' ? 'Until it failed' : 'Last answer', p.average, [
        p.average ? null : h('span', { class: 'detail-only', text: 'Too short to measure the speed' }),
        h('span', { class: 'detail-only', text: `${num(p.tokens)} tokens` }), h('span', { class: 'detail-only', text: `began after ${p.readMs < 9950 ? (p.readMs / 1000).toFixed(1) + ' s' : dur(p.readMs)}` })]];
    }
    const wait = job?.loading ? 'Starting the AI model' : !job || job.state === 'queued' ? 'Waiting' : job.state === 'paused' ? 'Paused' : job.tool ? 'Using a tool' : '';
    if (wait || !p || p.phase === 'resting') return [wait || 'Getting ready', null, p?.average ? [h('span', { class: 'detail-only', text: `${speed(p.average)} a second on average so far` })] : []];
    if (p.phase === 'reading') return ['Reading', null, [p.readMs >= 1000 ? dur(p.readMs) : null]];
    return [p.thinking ? 'Thinking' : 'Writing', p.now, [p.now === null ? 'measuring...' : null,
      p.average ? h('span', { class: 'detail-only', text: `${speed(p.average)} on average` }) : null, h('span', { class: 'detail-only', text: `${num(p.tokens)} tokens so far` })]];
  }
  function paint() {
    const [w, n, rest] = parts();
    el.hidden = !shown || !w;
    if (el.hidden) return;
    el.title = HINT + (pace?.about ? ABOUT : '');
    // In the Simple view nothing would be left of an answer that has ended but "Last answer".
    el.classList.toggle('detail-only', !!ended);
    el.classList.toggle('live', !ended && n !== null);
    word.textContent = w;
    fig.hidden = n === null;
    if (n !== null) swap(fig, h('b', { text: (pace.about ? 'about ' : '') + speed(n) }), ended ? ' tokens a second on average' : ' tokens a second');
    swap(more, rest.filter(Boolean).map(x => (typeof x === 'string' ? h('span', { text: x }) : x)));
  }

  live.on('state', st => {
    if (!jobId || ended) return;
    const j = (st.jobs || []).find(x => x.id === jobId);
    if (!j) return;
    job = { state: j.state, tool: !!j.tool, loading: j.state !== 'paused' && (st.loaded || []).some(l => l.brainId === j.brainId && l.state === 'loading') };
    if (j.pace) pace = { ...j.pace, thinking: j.thinking };
    paint();
  });
  live.on('pace', d => { if (d.jobId !== jobId || ended) return; pace = d; job = { state: 'running' }; paint(); });
  live.on('finished', j => { if (j.id !== jobId) return; ended = j.result || 'ok'; pace = j.pace || null; paint(); });

  return {
    el,
    /** A question was sent: the figures of the answer before it go. */
    start() { jobId = ''; pace = job = null; ended = ''; shown = true; paint(); },
    follow(id) { jobId = id; paint(); },
    clear() { jobId = ''; shown = false; paint(); },
  };
}
