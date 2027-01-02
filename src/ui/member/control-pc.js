// The PC itself: how warm it is, what else uses the graphics card, and what was done on it.
import { make, box, button, facts, pc, dialog, section, segments, empty, press, named, bar } from './kit.js';
import { day, mem, took, note, name, ownText, reading, lamp, tool } from './control-kit.js';

// ---------- temperatures

const NAMES = { gpu: 'Graphics card', cpu: 'Processor' }, WORD = { ok: ['Fine', 'go'], warm: ['Warm', 'wait'], hot: ['Too hot', 'bad'] }, FROM = 30, TO = 110;
export const warmth = s => WORD[s?.level] ?? null;
const at = c => `${Math.max(0, Math.min(100, (c - FROM) / (TO - FROM) * 100))}%`;
function missing(w, s, v) {
  if (s.resting) return 'The graphics card is asleep, because it has nothing to do.';
  if (s.lost) return 'It cannot be read just now.';
  if (w === 'gpu') return v.noCard ? 'No graphics card was found, so models run on the processor.' : 'This graphics card does not tell Atlas its temperature.';
  return v.system === 'win32' ? 'Windows does not tell Atlas how warm the processor is. Under Temperatures on your PC it says what helps.' : 'This computer does not tell Atlas how warm the processor is.';
}
export function openHeat() {
  const page = reading('Temperatures', { read: () => pc('/heat'), every: 1, draw: v => [
    ['trip', v.tripped ? note(`Atlas paused itself to cool down. The limit is ${v.tripped.limit} °C, and it reached ${v.tripped.c} °C. Press Resume on the overview to carry on.`, 'bad') : null],
    ...['gpu', 'cpu'].map(w => [w, sensor(w, v)]), ['set', named(button('Set limits', '', () => limits(page)), 'limits')], ['why', note('Pausing frees the graphics card. Running work keeps its place, and nothing starts again until you resume.')]] });
}
function sensor(w, v) {
  const s = v[w], [word, tone] = warmth(s) ?? [s.resting ? 'Asleep' : 'No reading', ''], known = s.c !== null, card = box('mg-card ct-heat', box('mg-head', make('h2', '', NAMES[w]), lamp(word, tone)));
  if (known) {
    const line = box('ct-scale'), fill = make('span', `ct-fill ${tone}`), mark = (c, cls) => { const m = make('i', cls); m.style.insetInlineStart = at(c); return m; };
    fill.style.width = at(s.c); line.append(fill, mark(s.warn, 'warn'), s.auto ? mark(s.stop, 'stop') : ''); line.setAttribute('aria-hidden', 'true');
    card.append(make('p', 'ct-big-number', `${s.c} °C`), line);
  }
  card.append(make('p', 'small', known ? (s.auto ? `Warns at ${s.warn} °C. Pauses the models at ${s.stop} °C.` : `Warns at ${s.warn} °C. The automatic stop is off.`) : missing(w, s, v))); return card;
}
async function limits(page) {
  const v = page.data(), fields = {};
  await dialog(end => {
    const f = make('form'), problem = make('p', 'problem'), go = make('button', 'primary', 'Save'); go.type = 'submit'; problem.setAttribute('role', 'alert');
    const number = (w, key, label) => { const l = make('label', '', label), i = make('input'); i.type = 'number'; i.inputMode = 'numeric'; i.min = v.lowest; i.max = v.highest; i.value = v[w][key]; i.id = `ct-${w}-${key}`; l.htmlFor = i.id; fields[w] = { ...fields[w], [key]: i }; return box('ct-field', l, i); };
    f.append(make('h2', '', 'Temperature limits'), make('p', '', 'In degrees Celsius. The automatic stop itself can only be turned off on the PC.'));
    for (const w of ['gpu', 'cpu']) f.append(make('h3', 'ct-sub', NAMES[w]), box('ct-pair', number(w, 'warn', 'Warn me at'), v[w].auto ? number(w, 'stop', 'Pause the models at') : make('p', 'small', 'The automatic stop is off.')));
    f.append(problem, box('mg-buttons', button('Cancel', '', () => end(false)), go));
    f.addEventListener('submit', async e => {
      e.preventDefault(); go.disabled = true; problem.textContent = '';
      const body = Object.fromEntries(Object.entries(fields).map(([w, all]) => [w, Object.fromEntries(Object.entries(all).map(([k, i]) => [k, i.valueAsNumber]))]));
      try { await pc('/heat', body); end(true); void page.load(true); } catch (err) { problem.textContent = err.message; go.disabled = false; }
    });
    return [f];
  });
}

// ---------- other programs on the card

export function openPrograms() {
  const page = reading('Programs on the graphics card', { read: () => pc('/gpu/programs'), draw(r) {
    if (!r.known) return [['none', empty('card', 'This PC does not tell Atlas which programs use the graphics card.')]];
    if (!r.programs.length) return [['none', empty('done', 'No other program was found on the graphics card.')]];
    return [['all', section('Right now', ...r.programs.map(p => box('ct-file', ownText('span', '', p.count > 1 ? `${p.name || '?'} (${p.count})` : p.name || '?'), make('span', 'mg-value', p.mb === null ? '' : mem(p.mb)))))],
      ['why', note('The numbers are approximate. A program has to be closed on the PC itself. Atlas does not close programs that are not its own.')], ['own', r.own ? note('Only programs of your own user account can be seen.') : null]];
  } });
  page.acts(tool('refresh', 'Look again', b => press(b, () => page.load())));
}

// ---------- what was done

const KIND = { text: 'An answer', image: 'A picture', video: 'A video' }, RESULT = { ok: ['Done', 'go'], failed: ['Failed', 'bad'], stopped: ['Stopped', ''] };
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** Things under a heading for each day. */
function byDay(all, row) { const days = new Map(); for (const x of all) { const d = day(x.at); days.set(d, [...days.get(d) ?? [], row(x)]); } return [...days].map(([d, rows]) => [`day ${d}`, section(d, ...rows)]); }

export function openActivity() {
  let only = '', rows = [], total = 0;
  const ask = before => pc(`/activity?counts=1&limit=50${only ? `&result=${only}` : ''}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
  const older = async b => { const last = rows[rows.length - 1], out = await press(b, () => ask(`${last.at}:${last.jobId}`)); if (!out) return; rows = [...rows, ...out.rows]; total = out.total; page.paint(); };
  const page = reading('What Atlas did', { top: segments('Result', [['', 'Everything'], ['failed', 'Failed']], only, v => { only = v; void page.load(); }), async read() { const out = await ask(); rows = out.rows; total = out.total; return out; },
    draw: () => (rows.length ? [...byDay(rows, r => { const [w, tone] = RESULT[r.result] ?? RESULT.stopped;
      return box('mg-group', box('mg-row', make('span', '', KIND[r.kind] ?? KIND.text), lamp(w, tone)), facts(clock(r.at), name(r.brain), r.who ? name(r.who) : '', `Took ${took(r.runMs)}`), r.detail && r.result === 'failed' ? make('p', 'small', r.detail) : null); }),
    ['older', rows.length < total ? named(button('Show older', '', older), 'older') : null], ['why', note('Only times and results are here, never what was asked or answered.')]] : [['none', empty('clock', only ? 'Nothing found.' : 'Nothing has been done yet.')]]) });
}

export function openChanges() {
  reading('Changes of settings', { read: () => pc('/changes'), draw: data => (data.changes.length ? byDay(data.changes, c => box('mg-group', make('p', 'ct-what', c.what), facts(clock(c.at), c.who === 'owner' ? '' : 'By Atlas itself'))) : [['none', empty('gear', 'Nothing was changed yet')]]) });
}

// ---------- use over days

const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** One number for each day, today last. Days without any are there too. */
export function daysOf(rows, days, now = new Date()) {
  const all = new Map(); for (const r of rows) { const x = all.get(r.bucket) ?? { jobs: 0, pictures: 0, runMs: 0 }; for (const k of Object.keys(x)) x[k] += r[k] ?? 0; all.set(r.bucket, x); }
  return Array.from({ length: days }, (_, i) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i), 12); return { at: d.getTime(), jobs: 0, pictures: 0, runMs: 0, ...all.get(key(d)) }; });
}
/** The next round number above, so that the line at the top has a name people can read. */
export function roundUp(n) { for (let p = 1; ; p *= 10) for (const m of [1, 2, 5]) if (m * p >= n && (m * p) % 2 === 0) return m * p; }
const requests = n => (n === 1 ? '1 request' : `${n} requests`);

export function openUsage() {
  let days = 7, by = 'brain', picked = -1;
  const again = () => { picked = -1; void page.load(); };
  const page = reading('Use', { top: segments('Time range', [[7, '7 days'], [30, '30 days']], days, v => { days = v; again(); }), read: () => pc(`/usage?days=${days}&by=${by}`), draw(data) {
    const all = daysOf(data.rows, data.days), sum = data.totals.reduce((n, t) => n + t.jobs, 0), most = Math.max(1, ...data.totals.map(t => t.jobs)), choice = segments('Group usage', [['brain', 'By model'], ['user', 'By person']], by, v => { by = v; again(); }); choice.dataset.days = data.days;
    if (!sum) return [['none', empty('overview', 'Nothing was done in this time.')]];
    return [['chart', chart(all, sum)], ['by', choice], ['who', section(by === 'brain' ? 'Models' : 'People', ...data.totals.slice(0, 20).map(t => box('mg-group', box('mg-row', ownText('span', '', t.key), make('span', 'mg-value', requests(t.jobs))), bar(t.jobs, most, t.key), facts(`Worked ${took(t.runMs)}`, t.pictures ? `Pictures: ${t.pictures}` : '', t.failed ? `Failed: ${t.failed}` : ''))))]];
  } });
  function chart(all, sum) {
    const top = roundUp(Math.max(...all.map(d => d.jobs))), head = make('p', 'ct-big-number'), sub = make('p', 'small'), bars = box('ct-bars'); let on = picked;
    const say = () => { const d = all[on]; head.textContent = d ? requests(d.jobs) : requests(sum); sub.textContent = d ? `${day(d.at)}. Worked ${took(d.runMs)}.` : all.length === 7 ? 'In the last 7 days' : `In the last ${all.length} days`; [...bars.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === on))); };
    all.forEach((d, i) => {
      const b = button(undefined, 'ct-bar', () => { picked = on = on === i ? -1 : i; say(); }), fill = make('span'); fill.style.height = `${d.jobs ? Math.max(2, d.jobs / top * 100) : 0}%`; b.append(fill); b.title = `${day(d.at)}: ${requests(d.jobs)}`; b.setAttribute('aria-label', b.title); bars.append(b);
    });
    // A finger that slides over the bars reads them one after the other.
    bars.addEventListener('pointermove', e => { if (e.pointerType !== 'touch' && !e.buttons) return; const b = document.elementFromPoint(e.clientX, e.clientY)?.closest('.ct-bar'), i = b ? [...bars.children].indexOf(b) : -1; if (i >= 0 && i !== on) { picked = on = i; say(); } });
    bars.setAttribute('role', 'group'); bars.setAttribute('aria-label', 'Requests per day'); head.setAttribute('role', 'status'); say();
    const short = d => new Date(d.at).toLocaleDateString([], all.length > 7 ? { day: 'numeric', month: 'short' } : { weekday: 'short' }), names = all.length > 7 ? [0, 10, 20, all.length - 1] : all.map((_, i) => i);
    return box('mg-card ct-chart', head, sub, box('ct-plot', box('ct-lines', make('span', '', String(top)), make('span', '', String(top / 2)), make('span', '', '0')), bars), box(`ct-days ${all.length > 7 ? 'far' : ''}`.trim(), ...names.map(i => make('span', '', short(all[i])))));
  }
}
