// The "Video" part of the Try it screen: a description, a shape and a length, then the finished video.
// Videos are made on this PC only, by a video model, and take many minutes: so the wait is always shown.
import { h, swap, api, act, toast, dur, plainReason, stepText, stepBar, stageWord } from './util.js';
import { icon } from './icons.js';
import { videoPlayer, pictureActions } from './picture-keep.js';

const BRAIN = 'atlas.try.vidbrain';     // the brain last picked here
const vid = { brainId: '', jobId: null, current: null, error: '', prompt: '' };
const els = {};
let live, shape = 'wide', have = null;

export function videoPanel(l) {
  live = l;
  els.brain = h('select', { id: 'vid-brain', onchange: e => { vid.brainId = e.target.value; window.atlasKeep.set(BRAIN, vid.brainId); } });
  els.prompt = h('textarea', { id: 'vid-prompt', rows: 3, placeholder: 'Waves rolling onto a beach at sunset, the camera moves slowly forward' });
  els.prompt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.form.requestSubmit(); } });
  els.shape = h('select', { id: 'vid-shape', onchange: e => { shape = e.target.value; } }, h('option', { value: 'wide', text: 'Wide, like a TV' }), h('option', { value: 'tall', text: 'Tall, like a phone' }));
  els.seconds = h('select', { id: 'vid-seconds' }, [[2, 'About 2 seconds'], [3, 'About 3 seconds'], [5, 'About 5 seconds']].map(([n, text]) => h('option', { value: n, text })));
  els.seconds.value = '3';
  els.seed = h('input', { id: 'vid-seed', type: 'number', min: 0, placeholder: 'Any' });
  els.make = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'vid-make' }, icon('video', 17), h('span', { text: 'Make the video' }));
  els.status = h('div', { class: 'pic-status', 'aria-live': 'polite' });
  els.view = h('div', { class: 'make-out' });
  els.form = h('form', { class: 'make-form', onsubmit: e => { e.preventDefault(); make(); } },
    h('h2', { text: 'Make a video' }),
    h('div', { class: 'field' }, h('label', { for: 'vid-prompt', text: 'Describe the video' }), els.prompt),
    h('div', { class: 'field' }, h('label', { for: 'vid-brain', text: 'Made by' }), els.brain),
    h('div', { class: 'row wrap pic-opts' },
      h('div', { class: 'field' }, h('label', { for: 'vid-shape', text: 'Shape' }), els.shape),
      h('div', { class: 'field' }, h('label', { for: 'vid-seconds', text: 'Length' }), els.seconds),
      h('div', { class: 'field detail-only' }, h('label', { for: 'vid-seed', text: 'Seed (optional)' }), els.seed)),
    els.make, els.status,
    h('p', { class: 'hint', text: 'A video can take many minutes, and a longer one takes more. It has no sound. Your graphics card is busy until it is done.' }));
  els.panel = h('div', { class: 'panel make' });
  live.on('finished', onFinished);
  renderView();
  return els.panel;
}

/** Chosen on another screen. */
export function pickVideo(id) { vid.brainId = id; window.atlasKeep.set(BRAIN, id); have = ''; }

export function videoState(st) {
  const makers = st.brains.filter(b => b.caps?.video);
  const ids = makers.map(b => b.id).join(',');
  if (have !== ids) {
    have = ids;
    if (makers.length) {
      els.brain.replaceChildren(...makers.map(b => h('option', { value: b.id, text: b.name })));
      const want = [vid.brainId, window.atlasKeep.get(BRAIN)].find(id => makers.some(b => b.id === id));
      if (want) els.brain.value = want;
      swap(els.panel, els.form, els.view);
    } else swap(els.panel, h('div', { class: 'make-none' }, icon('video', 28), h('h2', { text: 'Make a video' }), h('p', { text: 'Atlas can make short videos from a description, on this PC. It needs a video model first.' }),
      h('a', { class: 'btn primary', href: '#/models', 'data-key': 'vid-get' }, icon('download', 17), h('span', { text: 'Choose a video model' }))));
    vid.brainId = makers.length ? els.brain.value : '';
  }
  els.make.disabled = !vid.brainId || !!vid.jobId;
  renderStatus(st);
}

async function make() {
  if (els.make.disabled) return;      // one is being made already
  const prompt = els.prompt.value.trim();
  if (!prompt) { toast('Describe the video first.', true); els.prompt.focus(); return; }
  const c = (live.state?.brains || []).find(b => b.id === vid.brainId)?.config || {};
  const a = c.width || 832, b = c.height || 480, long = Math.max(a, b), short = Math.min(a, b);
  const body = { brainId: vid.brainId, prompt, seconds: Number(els.seconds.value), width: shape === 'tall' ? short : long, height: shape === 'tall' ? long : short };
  if (els.seed.value !== '') body.seed = Number(els.seed.value);
  vid.error = '';
  await act(els.make, async () => {
    const job = await api('/api/video', { method: 'POST', body });
    vid.jobId = job.id; vid.prompt = prompt;
    renderStatus(live.state);
  });
  els.make.disabled = !vid.brainId || !!vid.jobId;
}

function renderStatus(st) {
  if (!vid.jobId) { swap(els.status, vid.error ? h('p', { class: 'note bad', text: vid.error }) : null); return; }
  const j = st?.jobs?.find(x => x.id === vid.jobId);
  const stop = h('button', { type: 'button', class: 'btn small danger-outline', 'data-key': 'vid-stop' }, icon('stop', 13), h('span', { text: 'Stop' }));
  stop.addEventListener('click', () => act(stop, () => api(`/api/jobs/${encodeURIComponent(vid.jobId)}/stop`, { method: 'POST' })));
  let line, bar = null;
  if (!j || j.state === 'queued') { const q = st?.queue?.find(x => x.id === vid.jobId); line = q?.reason ? plainReason(q.reason) : 'Waiting for its turn...'; }
  else if (j.state === 'paused') line = 'Paused by the owner. Press Open on the Dashboard to carry on. The video starts again from the beginning.';
  else if ((st.loaded || []).some(l => l.brainId === j.brainId && l.state === 'loading')) line = 'Starting the AI model...';
  else if (j.progress?.total) { line = stepText(j.progress, 'video'); bar = stepBar(j.progress); }
  else { const w = stageWord(j.progress?.stage, 'video'); line = w ? `Now ${w}...` : 'Getting ready...'; }
  swap(els.status, h('div', { class: 'row pic-now' }, h('div', { class: 'grow' }, h('div', { class: 'pic-line', text: line }), bar), stop));
}

function onFinished(j) {
  if (j.kind !== 'video' || j.id !== vid.jobId) return;
  vid.jobId = null;
  els.make.disabled = !vid.brainId;
  if (j.result === 'ok') { j.prompt = vid.prompt; vid.current = j; renderView(); }
  else vid.error = j.result === 'stopped' ? 'The video was stopped.' : (j.detail || 'The video could not be made.');
  renderStatus(live.state);
}

function renderView() {
  const j = vid.current;
  if (!j) { swap(els.view, h('div', { class: 'pic-frame' }, h('div', { class: 'pic-empty' }, icon('video', 26), h('span', { text: 'Your video will appear here.' })))); return; }
  const actions = pictureActions(j.id, 'video');
  swap(els.view, h('div', { class: 'pic-frame' }, videoPlayer(j.id, 'pic-big', j.prompt, () => actions.markGone())), actions,
    h('p', { class: 'meta detail-only' }, [j.seconds ? `${j.seconds} seconds long` : null, j.seed !== undefined ? `Seed ${j.seed}: use the same number and the same words to get the same video again` : null, j.brainName, `waited ${dur(j.waitMs)}`, `made in ${dur(j.runMs)}`, j.detail || null].filter(Boolean).join(' · ')));
}
