// Atlas itself: its version, putting a new one in place while nobody is beside the PC, whether it starts by itself, and what it found when
// it checked itself.
import { make, box, button, facts, pc, ask, dialog, section, row, toggle, empty, press, named, open, put, bar, back } from './kit.js';
import { when, exactly, note, reading, prose } from './control-kit.js';

const big = v => (v.megabytes >= 1000 ? `${(v.megabytes / 1000).toFixed(1)} GB` : `${v.megabytes} MB`);
const CAN = new Set(['setup', 'appimage']);      // these need nobody at the PC. A .deb asks for a password there
const HAND = { deb: 'Your PC asks for its own password before it installs this. Press Install on the PC when you are there.', server: 'It is installed with one line that is typed on that computer. The PC shows it.', npm: 'This copy came from npm, and is updated with one line in a terminal on the PC.', snap: 'This copy came as a snap, and your system updates it by itself, mostly within a day.',
  service: 'Atlas runs as a background service here, so it cannot replace itself. An administrator installs the new version by hand.', source: 'This copy runs from the source code, and is updated on the PC.' };

export function openAtlas() {
  const page = reading('New versions of Atlas', { async read() { const [v, start] = await Promise.all([pc('/updates'), pc('/startup').catch(() => null)]); return { v, start }; }, every: 1, draw: ({ v, start }) => version(v, start) });
  const send = async (b, path, body = {}) => { const out = await press(b, () => pc(`/updates/${path}`, body)); if (out) await page.load(true); return out; };
  const key = (words, cls, k, run) => named(button(words, cls, run), k);
  async function install(b, v) {
    const yes = await dialog(end => [make('h2', '', `Install Atlas ${v.found}?`), make('p', '', 'Atlas closes on your PC and opens again by itself. This phone loses the connection for a minute or two, and finds it again by itself.'), make('p', '', 'Your models, chats and settings stay.'),
      make('p', 'small', v.kind === 'setup' ? 'Windows or Atlas may ask something on the PC\'s own screen, for example about text that is not saved there. If nobody is there to answer, it waits.' : 'If there is text on the PC that is not saved, Atlas asks about it there and waits for an answer.'),
      box('mg-buttons', button('Cancel', '', () => end(false)), button('Install', 'primary', () => end(true)))]);
    if (yes && await press(b, () => pc('/updates/install', {}))) waiting(v.found, v.version, page);
  }
  function version(v, start) {
    const acts = box('ct-stack'), title = v.found ? `Atlas ${v.found} is out` : v.doing ? 'Looking for a new version' : v.lookedAt && !v.problem ? 'You have the newest version' : 'Look for a new version';
    const words = [make('p', 'small', v.found && v.megabytes ? `You have ${v.version}. The new one is ${big(v)}.` : `You have ${v.version}.`)];
    if (v.doing) { words.push(make('p', '', v.percent === null ? v.doing : `${v.doing}: ${v.percent}%`)); if (v.percent !== null) words.push(bar(v.percent, 100, 'How far it is')); if (v.doing === 'Downloading') acts.append(key('Stop the download', '', 'stop', b => send(b, 'stop'))); }
    else if (!v.found) { acts.append(key('Look now', 'primary', 'look', b => send(b, 'look'))); if (v.lookedAt) words.push(make('p', 'small', `Looked ${when(v.lookedAt)}`)); }
    else if (!v.ready && v.megabytes && (CAN.has(v.kind) || v.kind === 'deb' || v.kind === 'server')) { words.push(make('p', 'small', 'You can keep working while it downloads. Nothing is installed until you say so.')); acts.append(key(`Download (${big(v)})`, 'primary', 'get', b => send(b, 'download'))); }
    else if (CAN.has(v.kind) && v.ready) { words.push(make('p', 'small', 'It is downloaded.')); acts.append(key('Install and restart', 'primary', 'install', b => install(b, v))); }
    if (v.found && !v.doing && !CAN.has(v.kind)) words.push(make('p', 'small', HAND[v.kind] ?? 'This copy of Atlas cannot replace itself. Install the new version on the PC.'));
    if (v.problem) words.push(make('p', 'problem', v.problem));
    return [['version', box('mg-card mg-group ct-pad', make('h2', '', title), ...words, acts.children.length ? acts : null)], [`notes ${v.found}`, v.found && v.notes ? section('What changed', box('mg-group', prose(v.notes))) : null],
      ['set', section('By itself', toggle('Look for a new version once a day', 'Atlas asks GitHub which versions there are. Nothing about you or your work is sent.', v.daily === true, on => pc('/updates/daily', { on })),
        start?.can ? toggle('Start when I sign in to the PC', 'Without it, this phone cannot reach Atlas after the PC was off.', start.atSignIn, on => pc('/startup', { atSignIn: on })) : start?.why ? row('Starts with the PC', 'On', 'Atlas runs as a background service.') : '')]];
  }
}

/** Until the PC is there again. It is asked every few seconds, and it says nothing while it is closed. */
function waiting(to, from, under) {
  let timer = 0, away = false, over = false; const began = Date.now(), page = open('Installing', { closed() { over = true; clearTimeout(timer); } });
  const show = (key, title, words, ...more) => put(page.el, [[key, box('mg-empty ct-wait-page', box(`ct-ring ${key}`), make('h2', '', title), make('p', '', words), ...more)]]);
  const done = (title, words) => { over = true; show('ready', title, words, box('mg-acts', button('Go on', 'mg-pill', () => location.reload()))); };
  const stuck = words => show('stuck', 'Still the old version', words, box('mg-acts', button('Back', 'mg-btn', async () => { await back(); void under.load(true); })));
  show('closing', 'Atlas installs the new version', 'You can leave this page. It goes on by itself on the PC.');
  async function look() {
    try {
      const now = await ask(''); if (over) return;
      if (now.version === to || (away && now.version !== from)) { done(`Atlas ${now.version} is running`, 'Your PC is back. Everything is where it was.'); return; }
      const v = away || Date.now() - began > 15_000 ? await pc('/updates').catch(() => null) : null; if (over) return;
      if (v?.problem) { stuck(v.problem); return; }
      // A phone in a tunnel also loses the PC for a moment, so the old version right after the start proves nothing yet.
      if (away && v && !v.doing && Date.now() - began > 45_000) { stuck('Atlas was closed and came back, but the new version is not in place. Try again, or look at the PC.'); return; }
      if (v && !v.doing && Date.now() - began > 60_000) stuck('The PC may be asking something on its own screen. This page goes on looking.');
    } catch (e) {
      if (over) return;
      if (e.status === 401) { done('Atlas is back', 'This phone has to open its page anew.'); return; }
      away = true;
      if (Date.now() - began > 10 * 60_000) show('gone', 'Your PC has not come back yet', 'It may be asking something on its own screen, or it is off. This page goes on looking.');
      else show('away', 'The PC is not connected right now', 'That is as it should be. Atlas starts again there, and this page finds it by itself.');
    }
    timer = setTimeout(look, 5000);
  }
  timer = setTimeout(look, 3000);
}

// ---------- what Atlas found when it checked itself

export function openCheck() {
  const page = reading('Self-check', { read: () => pc('/self-check'), every: 2, draw(v) {
    const r = v.report, go = named(button(v.busy ? 'Looking' : 'Look now', r ? '' : 'primary', async b => { if (await press(b, () => pc('/self-check/run', {}))) await page.load(true); }), 'check'); go.disabled = v.busy;
    if (!r) return [['none', empty('search', 'Atlas has not checked itself yet', 'It does that every night. It compares its own files, settings and keys with the last time.')], ['go', go]];
    const fine = !r.changed.length && !r.trouble.length;
    return [['head', box('mg-card mg-group ct-pad', make('h2', `mg-lamp ${fine ? '' : 'paused'}`.trim(), fine ? 'Nothing has changed, and nothing is wrong' : 'Look at this'), facts(`Checked ${when(r.at)}`, v.on ? 'Every night' : 'Only when you press'))],
      ['trouble', r.trouble.length ? section('Needs a look', ...r.trouble.map(t => make('p', 'ct-rest', t))) : null],
      ['changed', r.changed.length ? section('Changed since you last said it was fine', ...r.changed.map(c => row(c.name, '', exactly(c.at)))) : null],
      ['why', r.changed.length ? note('Was that you? Say so on the PC, in Settings, under Safety. If it was not you, change your PIN there.') : null], ['go', go]];
  } });
}
