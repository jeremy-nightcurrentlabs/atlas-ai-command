// Work on the PC that waits: for its turn, for a go, for somebody to say how it goes on, or to be sent.
import { make, box, button, iconButton, facts, pc, dialog, sure, say, section, link, empty, press, named, own, open, put } from './kit.js';
import { when, exactly, note, name, ownText, reading, prose, stopJob, lamp } from './control-kit.js';

const KIND = { text: 'An answer', image: 'A picture', video: 'A video' };

// ---------- the line: what waits for its turn. The PC tells it with the overview, so nothing more is asked for.

export function openLine(now) {
  const page = open('Waiting in line', { look: draw }), busy = new Set(); let list = [];
  const waits = () => list.filter(j => j.state === 'queued');
  async function clear(b) {
    const all = waits(), others = all.filter(j => j.by).length;
    const yes = await dialog(end => [make('h2', '', 'Empty the line?'), make('p', '', all.length === 1 ? '1 waiting request will be removed.' : `${all.length} waiting requests will be removed.`),
      others ? make('p', '', others === 1 ? '1 of them is from another person or PC.' : `${others} of them are from other people or PCs.`) : '', make('p', '', 'This cannot be undone. Running work goes on.'),
      box('mg-buttons', button('Cancel', '', () => end(false)), button('Empty it', 'primary', () => end(true)))]);
    if (!yes) return;
    const out = await press(b, () => pc('/queue/clear', { ids: all.map(j => j.id) })); if (!out) return;
    for (const j of all) busy.add(j.id); paint();
    say(out.removed === 1 ? 'Removed 1 waiting request.' : `Removed ${out.removed} waiting requests.`);
  }
  function row(j) {
    const title = j.about ? ownText('h3', '', j.about) : make('h3', '', KIND[j.kind] ?? KIND.text);
    const off = named(iconButton('Take it out of the line', 'close', 'ct-off', async b => {
      if (!await sure('Take it out of the line?', 'It is not done then. This cannot be undone.', 'Take it out')) return;
      if (await press(b, () => stopJob(j.id), 'It is out of the line.')) { busy.add(j.id); paint(); }
    }), `off ${j.id}`);
    return box('ct-line', make('span', 'ct-place', String(j.place)), box('ct-item-text', title, facts(name(j.brain), j.by ? name(j.by) : '', `Since ${when(j.createdAt)}`), j.why ? make('p', 'small ct-why', j.why) : null), j.state === 'queued' ? off : lamp('Paused', 'wait'));
  }
  function paint() {
    const all = list.filter(j => !busy.has(j.id)), some = waits().some(j => !busy.has(j.id));
    put(page.el, all.length ? [['list', box('mg-card mg-list', ...all.map(row))], ['clear', some ? named(button('Empty the line', 'ct-bad', clear), 'clear line') : null]]
      : [['none', empty('done', 'Nobody waits', 'What is asked now begins at once.')]]);
  }
  function draw(now) { if (!now) return; list = now.jobs.filter(j => j.place).sort((a, b) => a.place - b.place); paint(); }
  draw(now);
}

// ---------- work that was cut off when Atlas was closed

const DID = { made: 'New', changed: 'Changed', deleted: 'Deleted', moved: 'Moved' };
const WILL = { made: 'Is taken away', deleted: 'Comes back' };
const NOW = { changed: 'Changed', gone: 'Not there any more', new: 'New' };
const path = f => (f.path === '.' ? make('span', '', 'The rest of the project') : ownText('span', 'ct-path', f.path));
const files = (title, list, words) => (list.length ? section(title, ...list.slice(0, 50).map(f => box('ct-file', path(f), make('span', 'small', words(f)))), list.length > 50 ? make('p', 'small ct-rest', `And ${list.length - 50} more.`) : '') : null);

export function openCut() {
  const page = reading('Work that was cut off', { read: () => pc('/tasks'), every: 2, draw: data => (data.tasks.length ? [['why', note('Atlas was closed while it worked on these. They go on only when you say so.')],
    ['all', section('Waiting for you', ...data.tasks.map(t => named(link('', ownText('span', 'ct-two', t.goal), facts(name(t.folder), when(t.closedAt)), () => one(t.id)), `task ${t.id}`)))]] : [['none', empty('done', 'Nothing was cut off', 'When Atlas is closed in the middle of its work, you find it here.')]]) });
  function one(id) {
    const sub = reading('This was not finished', { read: async () => (await pc('/tasks')).tasks.find(t => t.id === id) ?? null, every: 2, draw: t => (t ? task(t) : [['gone', empty('done', 'This does not wait any more')]]), closed: () => page.load(true) });
    const ended = () => sub.close();
    async function goOn(b, t) {
      let brainId;
      if (t.choose) {
        const all = (await press(b, () => pc('/models')))?.models.filter(m => m.caps.text); if (!all) return;
        brainId = await dialog(end => [make('h2', '', 'Which model goes on?'), box('ct-choices', ...(t.trouble ? [] : [link('', 'The same as before', '', () => end('same'))]), ...all.map(m => link('', ownText('span', '', m.name), m.online ? 'on the internet' : '', () => end(m.id)))), box('mg-buttons', button('Cancel', '', () => end(false)))]);
        if (!brainId) return;
      } else if (!await sure('Go on with this?', 'Atlas goes on from where it was. It asks you before it runs a program or goes to the internet, as always.', 'Go on')) return;
      const out = await press(b, () => pc(`/tasks/${id}/resume`, brainId && brainId !== 'same' ? { brainId } : {})); if (!out) { await sub.load(true); return; }
      if (out.asking) { say('It goes on as soon as you allow the online model to work on it.'); await sub.load(true); } else { ended(); say('It goes on. You see it on the overview.'); }
    }
    async function takeBack(b) {
      const p = await press(b, () => pc(`/tasks/${id}/preview`)); if (!p) return;
      const of = s => p.files.filter(f => f.state === s), ready = of('ready'), edited = of('edited'), lost = of('lost'), over = new Set();
      const yes = await dialog(end => {
        const go = button('Restore', 'primary', () => end(true)), can = () => { go.disabled = !(ready.length + over.size); };
        const tick = f => { const l = make('label', 'ct-tick'), i = make('input'); i.type = 'checkbox'; i.addEventListener('change', () => { if (i.checked) over.add(f.path); else over.delete(f.path); can(); }); l.append(i, path(f)); return l; };
        const list = (title, all, one) => (all.length ? box('ct-part', make('h3', '', title), ...all.map(one)) : '');
        can(); return [make('h2', '', 'Restore before this task?'), ready.length + edited.length + lost.length ? '' : make('p', '', 'There is nothing to restore. The files are as they were before this task.'),
          list('These files go back', ready, f => box('ct-file', path(f), make('span', 'small', WILL[f.change] ?? 'Goes back to how it was'))),
          edited.length ? box('ct-part', make('h3', '', 'Changed later, so they stay as they are'), make('p', 'small', 'Tick a file to restore it anyway. A copy of how it is now is kept first.'), ...edited.map(tick)) : '',
          list('These cannot be restored', lost, f => box('ct-file', path(f), make('span', 'small', f.why || 'No copy of it was kept'))),
          p.commands ? make('p', 'small', 'Commands ran in this task. What they changed outside the project is not restored.') : '', box('mg-buttons', button('Cancel', '', () => end(false)), go)];
      });
      if (!yes) return;
      const out = await press(b, () => pc(`/tasks/${id}/restore`, { over: [...over] })); if (!out) return;
      const back = out.undone === 1 ? 'Restored: 1 file.' : out.undone ? `Restored: ${out.undone} files.` : 'No file was changed.';
      if (out.left.length || out.note) await dialog(end => [make('h2', '', out.left.length ? 'Not every file was restored' : 'Look at this too'), make('p', '', back), out.note ? make('p', '', out.note) : '', ...out.left.map(f => box('ct-file', path(f), make('span', 'small', f.why ?? ''))), box('mg-buttons', button('Close', 'primary', () => end(true)))]);
      else say(back);
      await sub.load(true);
    }
    async function leave(b) {
      if (!await sure('Leave it as it is?', 'The files stay as they are now. This task ends here, and Atlas cannot go on with it later.', 'Leave it')) return;
      if (await press(b, () => pc(`/tasks/${id}/leave`, {}), 'It ended here. The files stay as they are.')) ended();
    }
    function task(t) {
      const acts = box('ct-stack'), goes = !t.trouble || t.choose;
      const add = (words, cls, run) => { const b = named(button(words, cls, run), `${words} ${id}`); b.disabled = !!t.resuming; acts.append(b); };
      if (goes) add('Go on with it', 'primary', b => goOn(b, t));
      if (t.files.length && t.write) add('Take back what it changed', '', b => takeBack(b));
      add('Leave it as it is', 'quiet', b => leave(b));
      return [['head', box('mg-card mg-group ct-pad', ownText('p', 'ct-goal', t.goal), facts(name(t.folder), name(t.model), exactly(t.closedAt)))],
        ['trouble', t.trouble ? note(t.trouble, 'bad') : t.note ? note(t.note, 'wait') : null], ['asks', t.resuming ? note('It goes on as soon as you allow the online model to work on it.', 'wait') : null], ['acts', acts],
        ['cut', t.cut ? section('This was cut off', box('mg-group', make('h3', '', t.cut.title), t.cut.what ? own(make('pre', 'ct-code', t.cut.what)) : null, make('p', 'small', 'It is not known how far it came. Atlas does not repeat it by itself.'))) : null],
        ['plan', t.plan.length ? section('What you asked for', ...t.plan.map(l => box('ct-file', ownText('span', '', l.what), l.skip ? '' : lamp(l.done ? 'Done' : 'Open', l.done ? 'go' : '')))) : null],
        ['text', t.planText ? section('The plan', box('mg-group', prose(t.planText))) : null],
        ['files', files('Files it changed so far', t.files, f => (f.lost ? 'Cannot be restored' : DID[f.change] ?? 'Changed')) ?? note('It had not changed any files yet.')], ['since', files('Changed since then', t.since, f => NOW[f.now] ?? 'Changed')]];
    }
  }
}

// ---------- plans that wait for a go

export function openPlans() {
  const page = reading('Plans', { read: () => pc('/flows'), every: 2, draw(data) {
    const all = data.flows.filter(f => f.state === 'waiting');
    return all.length ? all.map(f => [f.id, plan(f)]) : [['none', empty('done', 'No plan waits for you', 'When Atlas made a plan for work in a workspace, you read it here and say go.')]];
  } });
  const send = async (b, id, path, body, said) => { if (await press(b, () => pc(`/flows/${id}/${path}`, body), said)) await page.load(true); };
  async function other(b, f) {
    const box1 = make('textarea'); box1.rows = 4; box1.setAttribute('aria-label', 'Say what should be different');
    const say1 = await dialog(end => [make('h2', '', 'Say what should be different'), make('p', '', 'Atlas then makes the plan anew. Nothing is changed in the project yet.'), box1, box('mg-buttons', button('Cancel', '', () => end(false)), button('Make a new plan', 'primary', () => { if (box1.value.trim()) end(box1.value.trim()); else box1.focus(); }))]);
    if (say1) await send(b, f.id, 'again', { say: say1 }, 'Atlas makes the plan anew.');
  }
  function plan(f) {
    const el = box('mg-card mg-group ct-pad', ownText('h3', '', f.goal), facts(name(f.folder), when(f.createdAt)), f.plan ? prose(f.plan) : null, ...f.steps.filter(s => s.note).map(s => make('p', 'small', s.note)),
      box('ct-stack', named(button('Go', 'primary', async b => { if (await sure('Start the work?', 'Atlas carries out this plan and changes files in the workspace. You can undo what it changed.', 'Go')) await send(b, f.id, 'go', {}, 'It has begun. You see it on the overview.'); }), `go ${f.id}`),
        named(button('Say what should be different', '', b => other(b, f)), `again ${f.id}`),
        named(button('Stop it', 'quiet', async b => { if (await sure('Stop this?', 'The plan is thrown away. Nothing was changed in the project.', 'Stop it')) await send(b, f.id, 'stop', {}, 'It is stopped.'); }), `stop ${f.id}`)));
    return el;
  }
}

// ---------- emails Atlas wrote

export function openDrafts() {
  const page = reading('Emails written for you', { read: () => pc('/drafts'), every: 4, draw: data => (data.drafts.length ? [['all', section('Drafts', ...data.drafts.map(d => named(link('', d.subject ? ownText('span', '', d.subject) : 'No subject', facts(name(d.to.join(', ')), when(d.at)), () => one(d.id)), `draft ${d.id}`)))], ['why', note('Nothing was sent. An email goes out only when you say so.')]]
    : [['none', empty('mail', 'No drafts', 'Emails that Atlas wrote for you wait here until you send them.')]]) });
  function one(id) {
    const sub = reading('Draft', { read: async () => (await pc('/drafts')).drafts.find(d => d.id === id) ?? null, closed: () => page.load(true), draw: d => (d ? draft(d) : [['gone', empty('done', 'This draft is not there any more')]]) });
    async function send(b, d) {
      const yes = await dialog(end => [make('h2', '', 'Send this email?'), make('p', '', `From ${d.from} to ${[...d.to, ...d.cc].join(', ')}.`), make('p', '', `Subject: ${d.subject}`), ...d.notes.map(n => make('p', 'small', n)), make('p', '', 'This cannot be undone.'), box('mg-buttons', button('Cancel', '', () => end(false)), button('Send it', 'primary', () => end(true)))]);
      if (!yes) return;
      const out = await press(b, () => pc(`/email/drafts/${id}/send`, { print: d.print })); if (!out) { await sub.load(true); return; }
      sub.close(); say(out.copy ? 'The email is sent.' : 'The email is sent. No copy could be put in your Sent folder.');
    }
    async function hand(b) {
      const out = await press(b, () => pc(`/email/drafts/${id}/hand-over`, {})); if (out) say(`It is in the folder "${out.folder}" of your mailbox. Nothing was sent.`);
    }
    function draft(d) {
      const go = named(button('Send', 'primary', b => send(b, d)), 'send'), fact = (label, text) => box('ct-fact', make('span', 'small', label), ownText('span', '', text)); go.disabled = !!d.locked;
      const el = box('mg-card mg-group ct-pad', fact('From', d.from), fact('To', d.to.join(', ')), d.cc.length ? fact('Copy to', d.cc.join(', ')) : null, fact('Subject', d.subject), own(make('p', 'ct-mail', d.text))); el.dataset.print = d.print;
      return [['mail', el], ['notes', d.notes.length ? section('Atlas noticed', ...d.notes.map(n => make('p', 'ct-rest', n))) : null], ['locked', d.locked ? note(d.locked, 'wait') : null],
        [`acts ${d.print}`, box('ct-stack', go, named(button('Save to my email\'s Drafts folder', '', hand), 'hand'), note('There you can finish and send it with the mail program on your phone.'))]];
    }
  }
}
