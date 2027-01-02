// What was kept on the PC: conversations, and pictures that were made.
import { make, box, button, facts, ask, pc, pcPicture, say, section, link, empty, press, named, choose, open } from './kit.js';
import { day, when, exactly, note, name, ownText, reading, prose, failed } from './control-kit.js';

const PLACE = { try: 'Try it', home: 'Home' };
const place = t => (t.place === 'ws' ? name(t.folder) : PLACE[t.place]);

// ---------- conversations

export function openTalks() {
  let find = '', wait = 0, most = 40;
  const input = make('input'); input.type = 'search'; input.placeholder = 'Search names and words'; input.setAttribute('aria-label', 'Search names and words'); input.autocomplete = 'off';
  input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => { find = input.value.trim(); most = 40; void page.load(); }, 350); });
  const page = reading('Conversations', { top: input, closed: () => clearTimeout(wait), read: () => pc(`/talks${find ? `?find=${encodeURIComponent(find)}` : ''}`), draw(data) {
    if (!data.list.length) return [['none', find ? empty('search', 'No conversation with these words.') : empty('chat', 'No conversations yet', data.keep ? 'What you say on the PC is kept there, and you can read it here.' : 'Your PC does not keep conversations now. You can change that there, in Settings.')]];
    const days = new Map(); for (const t of data.list.slice(0, most)) { const d = day(t.at); days.set(d, [...days.get(d) ?? [], t]); }
    const out = [...days].map(([d, all]) => [d, section(d, ...all.map(t => named(link('', t.name ? ownText('span', 'ct-two', t.name) : 'No name', t.hit ? ownText('span', 'small ct-two', t.hit) : facts(place(t), t.questions === 1 ? '1 question' : `${t.questions} questions`), () => read(t, page)), `talk ${t.id}`)))]);
    if (data.list.length > most) out.push(['older', button('Show older', '', () => { most += 40; page.paint(); })]);
    else if (data.more) out.push(['more', note('Older ones are found with the search.')]);
    return out;
  } });
}
const STATE = { stopped: 'Stopped', failed: 'This answer did not work.', cut: 'This answer was cut off.', running: 'Atlas is still writing this answer.' };
/** list: the page below, which is closed too when the conversation goes on in the chat. */
function read(t, list) {
  reading(t.name ? name(t.name) : 'Conversation', { read: () => pc(`/talks/${t.id}`), draw(data) {
    return [['about', box('ct-about', facts(place(data), exactly(data.at)))], ['before', data.before ? note(`${data.before} older questions are on the PC.`) : null],
      ...data.turns.map((x, i) => [`turn ${i}`, box('ct-turn', x.q ? ownText('p', 'say me', x.q) : null, x.files ? facts(...x.files.map(f => name(f))) : null, x.a ? prose(x.a) : null,
        x.error ? make('p', 'small', x.error) : STATE[x.state] ? make('p', 'small', STATE[x.state]) : null, facts(x.brain ? name(x.brain) : '', x.changed ? `Changed files: ${x.changed}` : '', ...(x.made ?? []).map(f => name(f))))]),
      ['end', window.atlasChat ? box('mg-foot-acts mg-dock', named(goOn(data, list), 'go on')) : null]];
  } });
}
/** The chat of this phone goes on with these words (member.js). outside: words of strangers came into it, so what goes out is asked about. */
function goOn(t, page) {
  return button('Go on in the chat', 'primary', async () => {
    const turns = t.turns.filter(x => x.q && x.a).map(x => ({ q: x.q, a: x.a, ...(x.job ? { job: x.job } : {}) }));
    if (!turns.length) { say('There is no answer in it to go on from.', true); return; }
    if (await window.atlasChat({ turns, title: t.name, workspace: t.workspaceId ? { id: t.workspaceId, name: t.folder } : null, outside: t.outside }) === false) return;
    page.close(); choose('chat');
  });
}

// ---------- pictures

const shown = new Map();      // pictures that were read once, for as long as this page is open
const pictureOf = id => { if (!shown.has(id)) { const p = pcPicture(`/pictures/${id}`); p.catch(() => shown.delete(id)); shown.set(id, p); } return shown.get(id); };
function picture(p, cls) {
  const img = make('img', cls); img.alt = 'A picture'; img.decoding = 'async';
  const go = () => pictureOf(p.id).then(src => { img.src = src; }, () => { img.classList.add('gone'); });
  return [img, go];
}
export function openPictures() {
  let most = 12; const seen = window.IntersectionObserver ? new IntersectionObserver(all => { for (const e of all) if (e.isIntersecting) { seen.unobserve(e.target); e.target.load?.(); } }, { rootMargin: '200px' }) : null;
  const page = reading('Pictures', { read: () => pc('/pictures'), every: 3, closed() { seen?.disconnect(); shown.clear(); }, draw(data) {
    if (!data.pictures.length) return [['none', empty('picture', 'No pictures yet', 'Pictures you had made are here until Atlas deletes them, after the time set on your PC.')]];
    const grid = box('ct-grid', ...data.pictures.slice(0, most).map(p => {
      const b = named(button(undefined, 'ct-thumb', () => one(p)), `pic ${p.id}`), [img, go] = picture(p, ''); b.setAttribute('aria-label', `A picture, ${when(p.at)}`); b.append(img);
      if (seen) { b.load = go; seen.observe(b); } else void go(); return b;
    }));
    // The pictures themselves come later, so the list is compared by what is in it.
    grid.dataset.all = data.pictures.slice(0, most).map(p => p.id).join(' ');
    if (grid.dataset.all === page.body.querySelector('.ct-grid')?.dataset.all) return [['grid', page.grid], ['more', page.more]];
    page.grid = grid; page.more = data.pictures.length > most ? button('Show more', '', () => { most += 12; page.paint(); }) : null;
    return [['grid', grid], ['more', page.more]];
  } });
}
async function save(p) {
  const blob = await ask(`/pc/pictures/${p.id}`, undefined, 'blob'), file = `Atlas ${p.id.slice(0, 8)}.png`;
  try { const f = new File([blob], file, { type: 'image/png' }); if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f] }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const url = URL.createObjectURL(blob), a = make('a'); a.href = url; a.download = file; a.hidden = true; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
function one(p) {
  const page = open('Picture'), [img, go] = picture(p, 'ct-big'); void go();
  pictureOf(p.id).catch(e => { img.replaceWith(failed(e, () => { page.close(); one(p); })); });
  page.el.append(img, facts(name(p.brain), exactly(p.at)));
  const acts = box('ct-stack', button('Save on this phone', 'primary', b => press(b, () => save(p))), button('Keep it on the PC', '', async b => {
    const out = await press(b, () => pc(`/pictures/${p.id}/keep`, {})); if (!out) return; b.disabled = true; b.textContent = 'Saved to Pictures'; say(out.already ? 'This picture was already saved. Atlas will not delete that copy.' : 'Saved. Atlas will not delete this copy.');
  }));
  page.el.append(acts, note('Atlas deletes pictures after the time set on your PC. One that was kept stays in the Pictures folder there.'));
}
