// Unloading a model from any screen. One that is at work would only be loaded again at once, so the owner is asked first what should happen to the work.
import { h, api, act, modal, toast, plural } from './util.js';

/** What this model is doing or about to do, as the screens count it. Work that runs on another PC does not hold it here. */
export const workOf = (st, id) => (st?.jobs || []).filter(j => j.brainId === id && !j.ranOn && ['queued', 'running', 'paused'].includes(j.state));

function stopToo(name, work) {
  const others = work.filter(j => j.userId !== 'owner').length;
  return modal(done => [
    h('h2', { id: 'dialog-title', text: `${name} is working` }),
    h('p', { text: 'If you only unload it, Atlas loads it again at once to go on with the work.' }),
    h('p', { text: `Stopping the work ends ${plural(work.length, 'request')}. What was done so far is kept.` }),
    others ? h('p', { text: others === 1 ? '1 of them is from another person or PC.' : `${others} of them are from other people or PCs.` }) : null,
    h('div', { class: 'row end' },
      h('button', { type: 'button', class: 'btn', 'data-key': 'unload-leave', onclick: () => done(false), text: 'Leave it' }),
      h('button', { type: 'button', class: 'btn danger', 'data-key': 'unload-stop', onclick: () => done(true), text: 'Stop the work and unload' })),
  ]).then(v => v === true);
}

export const unloadModel = (btn, id, name) => act(btn, async () => {
  let work = workOf(await api('/api/state'), id);
  if (work.length) {
    if (!(await stopToo(name, work))) return;
    // What came in while the question was open is not stopped. What waits goes first, so that it does not start in between.
    const asked = new Set(work.map(j => j.id));
    work = workOf(await api('/api/state'), id).filter(j => asked.has(j.id)).sort((a, b) => (a.state === 'queued' ? 0 : 1) - (b.state === 'queued' ? 0 : 1));
    for (const j of work) await api(`/api/jobs/${encodeURIComponent(j.id)}/stop`, { method: 'POST' });
  }
  await api(`/api/brains/${encodeURIComponent(id)}/unload`, { method: 'POST' });
  const more = workOf(await api('/api/state'), id).length;
  toast(more ? `${name} was unloaded, but other work is waiting for it, so Atlas loads it again.` : `Unloaded ${name}.`);
});
