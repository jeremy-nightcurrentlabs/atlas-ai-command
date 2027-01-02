// The talk with Home: the line to type in, the newest lines on the Home page, and the whole talk as a page of its own.
import { make, box, button, iconButton, icon, own, open, ask, pc, put, press } from './kit.js';
import { got, bad, load, fresh, watch, tell, said, undoable, today, dayNo, when, clock, failed, onForget } from './home-parts.js';
import { render } from './md.js';
import { aloud, canSpeak, drawing, forgetVoice, hush, isReading, know, micButton, onVoice, readAloud, setAloud, wake } from './voice.js';

const SPACE = 'home:pc', TRY = ['Put milk on the shopping list', 'Remind me in 1 hour to call Sam', 'What is on my lists?'], LIGHTS = 'Turn off all the lights';
const FIX_MS = 30_000, ANSWER_MS = 10 * 60_000;      // how long spoken words can be taken back, and how long an answer is waited for that is to be read aloud
let jobs = [], follow = 0, newest = 0, wanted = 0;      // wanted: until when new answers are read aloud, because something was said here
onVoice(() => tell());
const working = () => got.home?.typing || jobs.length > 0;
/** What the PC said about its work, every few seconds. */
export function heard(now) { jobs = now.jobs.filter(j => j.space === SPACE && !j.by).map(j => j.id); if (working()) look(); know(); }
/** Reads the talk. When Atlas has said something new, it may also have changed a list, a reminder or a lamp. */
async function look() {
  await load('home'); const all = got.home?.talk.filter(l => l.from === 'atlas') ?? [], last = all[all.length - 1]?.id ?? 0;
  // The answer is there before the PC says that its work is over.
  if (last !== newest) { if (!got.home?.typing) jobs = [];
    const text = all.filter(l => l.id > newest && l.text).map(l => l.text).join('\n'); newest = last;
    if (text && aloud() && Date.now() < wanted && !document.hidden) readAloud(text, words => said(words, true));
    await load('lists', 'reminders', 'devices', 'routines'); }
}
/** After something was said the answer often comes at once, so it is looked for a few times in quick order. Later looks come from heard(). */
function soon() { clearTimeout(follow); const waits = [400, 900, 1700, 3000]; const next = () => { const ms = waits.shift(); if (ms) follow = setTimeout(async () => { await look(); next(); }, ms); }; next(); }

/** spoken: a machine wrote these words down, so for the PC they are never a command and never an answer to one of its questions. */
export async function tellHome(text, spoken = false) {
  hush(); if (aloud()) wake();
  // Only what comes from now on is an answer to this.
  for (const l of got.home?.talk ?? []) if (l.from === 'atlas' && l.id > newest) newest = l.id;
  wanted = Date.now() + ANSWER_MS; await pc('/home/say', spoken ? { text, voice: true } : { text }); soon();
}

/** The line to type in. Each place has its own, and it stays the same element while the page around it is drawn anew. */
export function askForm(key) {
  const f = make('form', 'hm-ask'), i = make('input'), go = make('button', 'hm-send'); go.type = 'submit'; go.setAttribute('aria-label', 'Send'); go.append(icon('send'));
  i.type = 'text'; i.maxLength = 12_000; i.autocomplete = 'off'; i.enterKeyHint = 'send'; i.dir = 'auto'; i.placeholder = 'Ask or tell Atlas something'; i.setAttribute('aria-label', 'Ask or tell Atlas something'); i.dataset.k = key;
  let spoken = false, sent = '', late = 0;         // are the words in the box spoken ones; and what was spoken and sent just now
  const ready = () => { const none = !i.value.trim(); go.disabled = none; f.classList.toggle('vc-empty', none); if (none) spoken = false; }, problem = words => said(words, !!words);
  const all = box('hm-askbox', f), after = box('vc-after'), sentIs = words => { clearTimeout(late); sent = words; if (words) late = setTimeout(() => sentIs(''), FIX_MS); line(); };
  // Spoken words are sent at once, so there has to be a quick way back: what is still being worked on ends, and the words can be put right.
  const wrong = () => { const words = sent; sentIs(''); hush(); for (const id of jobs) ask(`/jobs/${id}/stop`, {}).catch(() => { /* it had ended */ }); i.value = words; spoken = true; ready(); i.focus(); };
  const line = () => put(after, [['stop', isReading() ? afterButton(drawing('speaker', 18), 'Stop reading', hush) : null], ['wrong', sent ? afterButton(icon('edit', 18), "That's wrong", wrong) : null]]);
  const mic = micButton({ form: f, problem, async words(text) {
    try { await tellHome(text, true); sentIs(text); } catch (x) { i.value = text; spoken = true; ready(); said(x.message, true); }
  } });
  const end = onVoice(line); i.addEventListener('input', ready); ready(); f.append(i, mic, go); all.append(after);
  f.addEventListener('submit', async e => {
    e.preventDefault(); const text = i.value.trim(), by = spoken; if (!text) return;
    // The box is emptied first, so that the next thing can be typed at once. It is filled again when it did not work.
    i.value = ''; ready(); said(''); sentIs('');
    try { await tellHome(text, by); } catch (x) { if (!i.value) { i.value = text; spoken = by; } ready(); said(x.message, true); }
  });
  /** The page it stands on was closed. */
  all.end = () => { end(); mic.end(); clearTimeout(late); };
  all.fill = words => { i.value = words; ready(); i.focus(); };
  return all;
}
const afterButton = (pic, words, run) => { const b = button(undefined, '', run); b.append(pic, make('span', '', words)); return b; };
const examples = f => box('hm-chips hm-try', ...(got.devices?.ready ? [LIGHTS, ...TRY] : TRY).map(t => button(t, 'hm-chip', b => f.fill(b.textContent))));
const dots = () => { const d = box('hm-dots', make('i'), make('i'), make('i')); d.setAttribute('role', 'status'); d.setAttribute('aria-label', 'Atlas is working'); return d; };
/** An answer in one short piece, without the marks of its formatting. */
const short = t => t.replaceAll(/```[^\n]*\n?|\*\*|__|`/g, '').replaceAll(/^#+ /gm, '').replaceAll(/\n{2,}/g, '\n').trim();

/** Under the line to type in on the Home page: what was said last, or a few things to begin with. */
export function newestLines(f) {
  const talk = got.home?.talk ?? [];
  if (!talk.length && !working()) return examples(f);
  let from = talk.length - 1; while (from > 0 && talk[from].from !== 'you') from--;
  const last = talk.slice(from), you = last[0]?.from === 'you' ? last.shift() : null, b = button(undefined, 'hm-last', () => openTalk());
  if (you) b.append(own(make('span', 'hm-last-you', short(you.text) || you.files.join(', '))));
  const words = last.map(l => short(l.text) || l.files.join(', ')).filter(Boolean).join('\n');
  if (words) b.append(own(make('span', 'hm-last-atlas', words.slice(0, 600)))); else if (last.some(l => l.picture)) b.append(make('span', 'hm-last-atlas', 'A picture Atlas made'));
  if (working()) b.append(dots());
  b.append(box('hm-last-more', make('span', '', 'The whole talk'), icon('more', 16))); b.dataset.k = 'talk'; return b;
}

// ---------- the whole talk

const pictures = new Map(); onForget(() => { pictures.clear(); jobs = []; newest = wanted = 0; clearTimeout(follow); forgetVoice(); });        // the pictures that were fetched, by the number of their line
async function picture(img, id) {
  try { if (!pictures.has(id)) { if (pictures.size > 20) pictures.clear(); pictures.set(id, (await pc(`/home?picture=${id}`)).picture); } img.src = pictures.get(id); } catch { img.replaceWith(make('p', 'small', 'That picture is no longer there.')); }
}
function bubble(l) {
  const el = own(make('div', l.from === 'you' ? 'say me' : 'say')), all = box('hm-line ' + l.from);
  if (l.text) { if (l.from === 'you') el.textContent = l.text; else render(el, l.text); all.append(el); }
  if (l.picture) { const i = make('img', 'hm-pic'); i.alt = 'A picture Atlas made'; i.addEventListener('load', () => all.dispatchEvent(new Event('grown', { bubbles: true }))); picture(i, l.id); all.append(i); }
  for (const f of l.files) all.append(box('hm-given', icon('file', 18), own(make('span', '', f))));
  return all;
}
export function openTalk() {
  const f = askForm('talk-say'), lines = box('hm-lines'), above = box('hm-above'), made = new Map(); let first = true;
  const o = open('Ask Home', { closed: () => { stop(); f.end(); }, look(now) { heard(now); fresh(10, 'home'); } }), place = o.el.parentNode;
  o.el.classList.add('hm-talk'); lines.setAttribute('aria-live', 'polite'); o.el.append(lines, box('hm-dock mg-dock', above, f));
  const anew = iconButton('New conversation', 'edit', 'hm-bar', b => press(b, async () => { await pc('/home/clear', {}); made.clear(); jobs = []; await load('home'); undoable('A new conversation.', async () => { await pc('/home/clear/undo', {}); await load('home'); }); }));
  const loud = button(undefined, 'mg-icon hm-bar vc-loud', () => { setAloud(!aloud()); said(aloud() ? 'Atlas reads its answers aloud.' : 'Atlas does not read aloud any more.'); }); loud.append(drawing('speaker')); loud.setAttribute('aria-label', 'Read answers aloud');
  const end = () => { place.scrollTop = place.scrollHeight; }, atEnd = () => place.scrollHeight - place.scrollTop - place.clientHeight < 80;
  lines.addEventListener('grown', () => { if (place.scrollHeight - place.scrollTop - place.clientHeight < 500) end(); });
  const draw = () => {
    if (!o.open()) return; const v = got.home, talk = v?.talk ?? [], stay = first || atEnd(), all = []; let was = null;
    for (const l of talk) {
      if (!was || l.at - was.at > 3_600_000) all.push([`when ${l.id}`, make('p', 'hm-when', dayNo(l.at) === dayNo(today()) ? clock(l.at) : when(l.at))]);
      if (!made.has(l.id)) made.set(l.id, bubble(l)); all.push([l.id, made.get(l.id)]); was = l;
    }
    if (!v && bad.home) all.push(['bad', failed(bad.home, () => load('home'))]);
    if (v && !talk.length) all.push(['hello', box('hm-hello', make('h2', '', 'What can I do for you?'), make('p', '', 'Lists, reminders, lights, the weather, your calendar. Write it in your own words.'))]);
    if (working()) all.push(['work', box('hm-work', dots(), jobs.length ? button('Stop', 'mg-btn', b => press(b, async () => { for (const id of jobs) await ask(`/jobs/${id}/stop`, {}); await load('home'); }, 'It is stopped.')) : null)]);
    put(lines, all); put(above, [['try', v && !talk.length ? examples(f) : null]]); loud.setAttribute('aria-pressed', String(aloud())); o.acts(...(canSpeak() ? [loud] : []), ...(talk.length ? [anew] : []));
    if (stay && v) { end(); first = false; }
  };
  const stop = watch(draw); draw(); load('home'); return o;
}

// ---------- the summary of the day

const SEEN = 'atlas.brief';
const readAt = () => { try { return Number(localStorage.getItem(SEEN)) || 0; } catch { return 0; } };
/** The words for its row: how things stand, and whether there is one that was not read yet. */
export function brief() {
  const b = got.checkins?.brief; if (!b) return null;
  return { busy: b.busy, text: b.text, at: b.last, anew: !!b.text && b.last > readAt(), next: b.on ? b.at : '' };
}
export function openBrief(settings) {
  const draw = () => {
    if (!o.open()) return; const b = brief(); if (!b) return;
    if (b.text && b.anew) try { localStorage.setItem(SEEN, String(b.at)); } catch { /* it is called new once more */ }
    const words = own(make('div', 'say')); if (b.text) render(words, b.text);
    const make1 = button(b.busy ? 'Putting it together...' : b.text ? 'Make a new one' : 'Make one now', b.text ? '' : 'primary', x => press(x, async () => { await pc('/home-checkins/brief/now', {}); await load('checkins'); wait(); })); make1.disabled = b.busy;
    put(o.el, [['text', b.text ? box('mg-card', make('p', 'small', when(b.at)), words) : box('mg-empty', icon('sun', 28), make('p', '', 'The weather, your calendar, reminders, parcels and unread email in one short message. You choose what belongs in it.'))],
      ['go', box('mg-acts', make1, button('Settings', 'quiet', settings))]]);
  };
  let timer = 0;
  const wait = () => { clearTimeout(timer); timer = setTimeout(async () => { await load('checkins'); if (got.checkins?.brief.busy && o.open()) wait(); else tell(); }, 1500); };
  const o = open('Your summary of the day', { closed: () => { clearTimeout(timer); stop(); } }), stop = watch(draw);
  draw(); load('checkins').then(() => { if (got.checkins?.brief.busy) wait(); });
}
