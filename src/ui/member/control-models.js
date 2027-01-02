// The models on the PC: what each can do, loading and unloading, which one answers, and getting new ones.
import { make, box, button, facts, pc, dialog, choice, sure, say, section, link, bar, empty, press, named } from './kit.js';
import { size, mem, note, lamp, name, ownText, reading, stopJob } from './control-kit.js';

function canDo(c) {
  const all = [];
  if (c.text) all.push('Writes answers');
  if (c.sees) all.push('Can see pictures');
  if (c.image) all.push('Draws pictures');
  if (c.video) all.push('Makes videos');
  if (c.hears) all.push(c.text ? 'Hears speech' : 'Writes down speech');
  return all;
}
function state(m) {
  if (m.keyGone) return lamp('Its key is gone', 'bad');
  if (m.state === 'busy') return lamp('Working', 'go');
  if (m.state === 'loading') return lamp('Starting', 'wait');
  return m.state ? lamp('Ready', 'go') : '';
}
const many = (n, one, more) => (n === 1 ? one : more);

// ---------- what is there

export function openModels() {
  const page = reading('Models', { read: () => pc('/models'), every: 1, draw });
  const keep = async (b, m, on) => {
    const now = await press(b, () => pc('/models')); if (!now) return;
    const ids = now.chosen.filter(id => id !== m.id); if (on) ids.push(m.id);
    if (await press(b, () => pc('/together', { ids }), on ? 'Saved. Atlas loads it as soon as there is room.' : 'Saved.')) await page.load(true);
  };
  /** One that is at work would only be loaded again at once, so it is asked first what should happen to the work. */
  async function unload(b, m) {
    const now = (await press(b, () => pc('/models')))?.models.find(x => x.id === m.id); if (!now) return;
    if (now.work.length) {
      const yes = await dialog(end => {
        const all = [make('h2', '', 'This model is working'), make('p', '', 'If you only unload it, Atlas loads it again at once to go on with the work.'),
          make('p', '', many(now.work.length, 'Stopping the work ends 1 request. What was done so far is kept.', `Stopping the work ends ${now.work.length} requests. What was done so far is kept.`))];
        if (now.others) all.push(make('p', '', many(now.others, '1 of them is from another person or PC.', `${now.others} of them are from other people or PCs.`)));
        return [...all, box('mg-buttons', button('Leave it', '', () => end(false)), button('Stop the work and unload', 'primary', () => end(true)))];
      });
      if (!yes) return;
    }
    const done = await press(b, async () => { for (const id of now.work) await stopJob(id); return pc(`/brains/${encodeURIComponent(m.id)}/unload`, {}); });
    if (done) say(done.unloaded === false ? 'It was not loaded any more.' : 'It is off the graphics card.');
    await page.load(true);
  }
  async function show(m, data) {
    const kept = data.chosen.includes(m.id), usual = data.usual === m.id, about = [...canDo(m.caps)];
    const does = await dialog(end => {
      const rows = [];
      if (m.canKeep) rows.push(kept ? choice('undo', 'Do not keep it loaded', 'It is loaded when it is needed, and makes room when it is not.', () => end('free'))
        : choice('up', m.state ? 'Keep it loaded' : 'Load it and keep it loaded', 'It starts answering at once. When another model needs the room, it makes way and comes back afterwards.', () => end('keep')));
      if (m.state) rows.push(choice('down', 'Take it off the graphics card', kept ? 'It is then no longer kept loaded. The model stays on the PC.' : 'Frees the room it takes. Atlas loads it again when it is needed.', () => end('unload')));
      if (m.caps.text) rows.push(usual ? choice('chat', 'Let Atlas choose who answers', 'This model answers now when you did not choose one.', () => end('auto')) : choice('chat', 'Let it answer by default', 'It answers in chat rooms and at Home when nobody chose another model.', () => end('usual')));
      return [ownText('h2', '', m.name), facts(...about), facts(m.bytes ? `${size(m.bytes)} on disk` : '', m.needMb ? `Needs ${mem(m.needMb)} of the card` : ''), m.why ? make('p', 'small', m.why) : '',
        box('ct-choices', ...rows), rows.length ? '' : make('p', 'small', 'This model runs somewhere else, so there is nothing to set here.'), box('mg-buttons', button('Close', '', () => end(false)))];
    });
    const b = page.body.querySelector(`[data-k="model ${m.id}"]`) ?? button('', '', () => {});
    if (does === 'keep' || does === 'free') await keep(b, m, does === 'keep');
    if (does === 'unload') await unload(b, m);
    if (does === 'usual' || does === 'auto') { if (await press(b, () => pc('/models/usual', { id: does === 'usual' ? m.id : '' }), does === 'usual' ? 'Saved: it answers by default.' : 'Saved: Atlas chooses.')) await page.load(true); }
  }
  function row(m, data) {
    const where = m.pc || m.company || '', more = facts(canDo(m.caps)[0] ?? '', where ? name(where) : m.bytes ? size(m.bytes) : '', data.usual === m.id ? lamp('Answers by default', 'brass') : '', data.chosen.includes(m.id) ? 'Kept loaded' : '');
    return [`m ${m.id}`, named(link('', ownText('span', '', m.name), more, () => show(m, page.data()), state(m)), `model ${m.id}`)];
  }
  const group = (key, title, list, data) => {
    if (!list.length) return [key, null];
    // What is drawn is a list of its own, so that only the row that changed is drawn anew.
    const s = section(title, ...list.map(m => row(m, data)[1])); return [key, s];
  };
  function draw(data) {
    if (!data.models.length) return [['none', empty('brain', 'No model yet', 'Get one that suits your PC.', button('Get models', 'mg-pill', openShop))]];
    const here = data.models.filter(m => !m.pc && !m.online && m.place === 'this-pc'), on = here.filter(m => m.state), off = here.filter(m => !m.state), other = data.models.filter(m => !here.includes(m));
    return [['paused', data.open ? null : note('Atlas is paused, so no model is loaded until you resume.')],
      group('on', 'Loaded now', on, data), group('off', on.length ? 'Loaded when needed' : 'On this PC', off, data), group('other', 'Somewhere else', other, data), ['more', section('More', link('down', 'Get models', '', openShop))]];
  }
  return page;
}

// ---------- getting new ones

const FIT = { great: ['Runs well', 'go'], inside: ['Runs, but not fast', ''], ok: ['Fits, only just', ''], split: ['Runs with your other PCs', ''], mixed: ['Slower, uses memory too', 'wait'], shared: ['Shares card and memory', ''], slow: ['Slow, no graphics card', 'wait'], no: ['Too big for this computer', 'bad'] };
const BUSY = new Set(['waiting', 'downloading', 'checking']);
const fitOf = (m, data) => FIT[m.fit === 'mixed' && m.experts ? 'shared' : m.fit === 'great' && data.builtIn ? 'inside' : m.fit] ?? FIT.no;
const percent = d => (d.totalBytes > 0 ? Math.min(100, Math.floor(d.doneBytes / d.totalBytes * 100)) : 0);
const whole = d => !d.loose && d.totalBytes > 0 && d.doneBytes >= d.totalBytes;
function far(d) {
  if (d.state === 'waiting') return 'Waiting to start';
  if (d.state === 'downloading') return `Downloading: ${percent(d)}% (${size(d.doneBytes)} of ${size(d.totalBytes)})`;
  if (d.state === 'checking') return 'Checking the download is genuine';
  if (d.state === 'done') return 'Ready to use.';
  if (d.state === 'failed') return d.error ? `The download did not finish. ${d.error}` : 'The download did not finish.';
  if (d.loose) return `Takes up ${size(d.keptBytes)}. No model in the list uses it any more.`;
  return d.keptBytes ? `Paused at ${percent(d)}%. ${size(d.keptBytes)} is kept on this computer.` : 'Paused. Nothing is kept on this computer.';
}
function left(d) {
  if (d.state !== 'downloading' || !d.perSecond) return '';
  const min = Math.ceil((d.totalBytes - d.doneBytes) / d.perSecond / 60);
  return min < 2 ? 'Less than 2 minutes left' : min < 120 ? `About ${min} minutes left` : `About ${Math.round(min / 60)} hours left`;
}

export function openShop() {
  let find = '', wait = 0;
  const input = make('input'); input.type = 'search'; input.placeholder = 'Search the models'; input.setAttribute('aria-label', 'Search the models'); input.autocomplete = 'off';
  input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => { find = input.value.trim(); void page.load(); }, 350); });
  const page = reading('Get models', { top: input, every: 1, draw, closed: () => clearTimeout(wait), read: () => pc(`/catalog${find ? `?find=${encodeURIComponent(find)}` : ''}`) });
  const send = async (b, path, body, said) => { await press(b, () => pc(path, body), said); await page.load(true); };
  const of = key => page.data()?.downloads.find(d => d.key === key);

  async function get(b, m) {
    const fit = fitOf(m, page.data()), room = page.data().diskFreeMb * 1048576 - m.bytes;
    const yes = await dialog(end => [ownText('h2', '', m.name), make('p', '', `This downloads ${size(m.bytes)} to your PC. You can keep using Atlas meanwhile.`), box('ct-facts', lamp(fit[0], fit[1])), make('p', 'small', m.words),
      m.abliterated ? make('p', 'small', 'Its built-in refusals were taken out, so it answers things the original would not. It can also be a little less accurate.') : '', m.note ? make('p', 'small', m.note) : '',
      m.terms ? make('p', 'small', m.terms) : '', m.untried ? make('p', 'small', 'New in this list. Set up as its makers advise, but not yet tried by the makers of Atlas.') : '',
      make('p', 'small', `Licence: ${m.licence || 'not stated'}`), make('p', 'small', room > 0 ? `After that, about ${size(room)} is free on the disk.` : 'There is not enough free disk space for it.'),
      box('mg-buttons', button('Cancel', '', () => end(false)), button('Download', 'primary', () => end(true)))]);
    if (yes) await send(b, '/catalog/download', { id: m.id, file: m.file }, 'The download has begun.');
  }
  function item(m, data) {
    const d = of(`${m.id}/${m.file}`), [words, tone] = fitOf(m, data), here = m.installed || d?.state === 'done', busy = d && BUSY.has(d.state);
    const act = here ? make('span', 'mg-value', 'On your PC') : busy ? make('span', 'mg-value', `${percent(d)}%`) : named(button('Get', 'mg-btn', b => get(b, m)), `get ${m.id}`);
    if (act.tagName === 'BUTTON') { act.setAttribute('aria-label', `Get ${m.name}, ${size(m.bytes)}`); act.disabled = !data.canFetch || !m.usable; }
    return box('ct-item', box('ct-item-text', ownText('h3', '', m.name), facts(size(m.bytes), name(m.publisher)), box('ct-facts', lamp(words, tone), m.busy ? make('span', 'small', 'Not enough room on the graphics card right now') : null)), act);
  }
  function load(d) {
    const busy = BUSY.has(d.state), acts = box('ct-acts'), [id, f] = [d.id, d.key.slice(d.id.length + 1)];
    if (busy) acts.append(named(button('Pause', 'mg-btn', b => send(b, '/catalog/cancel', { key: d.key }, 'Paused. You can carry on later.')), `pause ${d.key}`));
    else if (d.state === 'done') acts.append(named(button('Clear', 'mg-btn', b => send(b, '/catalog/clear', { key: d.key })), `clear ${d.key}`));
    else {
      if (!d.loose) acts.append(named(button(whole(d) ? 'Add to your models' : 'Carry on', 'mg-btn', b => send(b, '/catalog/download', { id, file: f }, 'It goes on.')), `carry ${d.key}`));
      if (d.keptBytes) acts.append(named(button('Delete', 'mg-btn ct-bad', async b => {
        if (await sure('Delete this download?', `This deletes ${size(d.keptBytes)} from this computer and cannot be undone.`, 'Delete it')) await send(b, '/catalog/discard', { key: d.key }, 'It is deleted.');
      }), `drop ${d.key}`));
      else acts.append(named(button('Clear', 'mg-btn', b => send(b, '/catalog/clear', { key: d.key })), `clear ${d.key}`));
    }
    return box('mg-group', ownText('h3', '', d.name), make('p', d.state === 'failed' ? 'problem' : 'small', far(d)), busy ? bar(percent(d), 100, 'How far it is') : null, left(d) ? make('p', 'small', left(d)) : null, acts);
  }
  function draw(data) {
    const out = [['off', data.canFetch ? null : note('Downloads are turned off on your PC. Turn them on there, in Settings.')]];
    if (data.found) {
      out.push(['found', data.found.length ? section('Found', ...data.found.map(m => item(m, data))) : empty('search', 'Nothing found', 'Check the spelling, or search for a shorter part of the name.')]);
      if (data.more) out.push(['more', note(`And ${data.more} more. Type more of the name to find them.`)]);
      return out;
    }
    if (data.downloads.length) out.push(['loads', section('Downloads', ...data.downloads.map(load))]);
    for (const t of data.good) out.push([`t ${t.id}`, section(t.name, ...t.models.map(m => item(m, data)))]);
    if (!data.good.length) out.push(['none', empty('brain', 'Nothing in the list suits this computer as it is now.', 'You can still search for a model by its name.')]);
    return out;
  }
  return page;
}
