// Atlas looks first: asked to repair a page, it tries the page itself before the model's first round and tells the model what
// it measured. The last test opens real pages and is skipped where no window can be opened.
import { TUNES } from '../src/core/tunes.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir, textCfg, finished, sleep, until } from './helpers.ts';
import { asked, buttonsOf, keysOf, pageOf, section, wanted, type Seen } from '../src/core/parts/first-look.ts';
import { roomCommand, type Trial } from '../src/core/try-page.ts';

const room = roomCommand();
const canTry = !!room && (process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY);
const command = room && process.getuid?.() === 0 ? [room[0], '--no-sandbox', ...room.slice(1)] : room;
const view = (text: string, moved: number | null = 0, more: object = {}) => ({ text, buttons: [], canvas: 0, moved, ...more });
const trial = (...seen: any[]): Trial => ({ seen, faults: [], boxes: [], outside: [], missing: [] });
const LIGHTS = 'lights.html should be this: a Christmas light show. Number keys 1 to 5 switch between five light patterns, and the space bar starts and stops them. Add a Play button for Jingle Bells and a speed slider. Some of it does not work or look right. Find out what, and repair it.';

test('only a request to repair or check a page that is there is looked at, and the word lists stay small', () => {
  for (const yes of [LIGHTS, 'The Play button is broken, fix it', 'Can you repair index.html?', 'key 3 doesn\'t work', 'Check that the game works', 'the lights are wrong', 'Nothing happens when I press Space', 'Make it work please'.replace('Make it', 'Please make it')])
    assert.equal(wanted(yes), true, yes);
  for (const no of ['Make lights.html: a Christmas light show with a Play button', 'Why does the Play button not work?', 'What does fix() do in lights.html?', 'How do I repair this?', 'It is broken, so write a new page from scratch', 'Add a second page, the first is wrong', 'Make the tree bigger', 'Does key 3 not work for you?', 'Add a prefix to the title'])
    assert.equal(wanted(no), false, no);
  // the screen sends the open file along: only the person's words count, and that file is the page
  const a = asked('Repair it.\n\nThis is the file web/show.html:\n\n```html\n<p>nothing is broken in other.html</p>\n```\n\nIf you change the file, change it in the workspace.');
  assert.deepEqual(a, { words: 'Repair it.', open: 'web/show.html' }); assert.deepEqual(asked('Repair it.'), { words: 'Repair it.', open: '' });
  const has = (...l: string[]) => (p: string) => l.includes(p);
  assert.equal(pageOf('Repair it.', 'web/show.html', ['a.html', 'b.html'], has('web/show.html')), 'web/show.html');
  assert.equal(pageOf('Fix lights.html', '', ['lights.html', 'b.html'], has('lights.html', 'b.html')), 'lights.html'); assert.equal(pageOf('Fix .\\web\\lights.htm please', 'app.js', [], has('web/lights.htm')), 'web/lights.htm');
  assert.equal(pageOf('Fix new.html', '', ['lights.html'], has('lights.html')), null, 'a page that is not there is not replaced by another');
  assert.equal(pageOf('Fix the link from a.html to b.html', '', ['a.html', 'b.html'], has('a.html', 'b.html')), null, 'two names: nobody knows which');
  assert.equal(pageOf('It is broken', '', ['notes.md', 'only.html', 'app.js'], has('only.html')), 'only.html'); assert.equal(pageOf('It is broken', '', ['a.html', 'b.html'], has('a.html', 'b.html')), null); assert.equal(pageOf('It is broken', '', ['app.js'], has()), null);
  const k = keysOf(LIGHTS); assert.deepEqual([k.range!.from, k.range!.to, k.space, k.arrows], [1, 5, true, []]); assert.match(k.range!.what, /^Number keys 1 to 5 switch[^]*stops them\.$/);
  assert.deepEqual(keysOf('The arrow keys move the ship. Fix it.').arrows, ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']); assert.deepEqual(keysOf('the left arrow and the Right Arrow steer').arrows, ['ArrowLeft', 'ArrowRight']);
  assert.deepEqual(keysOf('Leave some space between the keys 5 to 1'), { space: false, arrows: [] }); assert.equal(keysOf('press Space to jump').space, true);
  // buttons the request names come first; what may empty or leave the page, or has nothing to stop yet, is not pressed
  const b = buttonsOf(['Stop', 'Faster', 'Play', 'Reset all', 'Send', 'Play', '#x', 'A', 'B', 'C', 'D', 'E', 'F'], 'the play button is wrong');
  assert.deepEqual(b, { press: ['Play', 'Faster', 'A', 'B', 'C', 'D'], named: ['Play'], risky: ['Reset all', 'Send'], ends: ['Stop'], more: 2 });
});

test('the section says what was measured, in few letters, and one line when nothing stands out', () => {
  const open = trial({ ...view('Pattern 1', null), buttons: ['Play'] });
  const seen: Seen = { page: 'lights.html', open, risky: ['Reset'], ends: ['Stop'], late: ['click "Slower"'], tried: [
    { did: 'keys 1 to 5', ok: false, facts: '"press 2", "press 1" changed at most a text or a button, and nothing else one can see, on a freshly opened page with nothing else pressed before. With Space pressed first, each of the keys 1 to 5 changed what one sees' },
    { did: 'press Space', ok: true, facts: 'after "press Space", 1.4% of the page besides the text looked different', heard: true }, { did: 'click "Play"', ok: false, facts: 'after "click Play", nothing changed at all' }] };
  const s = section(seen);
  assert.match(s, /^Atlas tried lights\.html before you began, each time on a freshly opened page[^\n]*This was measured, not guessed:\n- It opened without faults\.\n- "press 2", "press 1" changed at most a text[^\n]*With Space pressed first, each of the keys 1 to 5 changed what one sees\.\n- After "click Play", nothing changed at all\.\n- Each of these changed what one sees: press Space \(sound could be heard\)\.\n- Not pressed, because it may empty or leave the page: "Reset"\.\n- Not pressed, because nothing runs yet on a freshly opened page: "Stop"\.\n- No time was left to try: click "Slower"\.\nBegin with what did nothing/);
  assert.ok(s.length < 1200, String(s.length)); assert.doesNotMatch(s, /—/);
  // a small memory gets less: the least important lines go first, the faults stay
  const few = section(seen, 620); assert.ok(few.length <= 620); assert.match(few, /"press 2", "press 1" changed at most a text/); assert.doesNotMatch(few, /No time was left/); assert.match(few, /Nothing else was tried\.$/);
  const good = section({ ...seen, late: [], risky: [], tried: [{ did: 'keys 1 to 5', ok: true, facts: 'x' }, { did: 'click "Play"', ok: true, facts: 'y', heard: true }] });
  assert.doesNotMatch(good, /\n/); assert.match(good, /It opened without faults, and each of these changed what one sees: keys 1 to 5; click "Play" \(sound could be heard\)\. That something changed does not prove that it is right\. Not pressed, because nothing runs yet on a freshly opened page: "Stop"\. Nothing else was tried\.$/);
  // what the page said while it opened
  const bad = section({ ...seen, tried: [], late: [], risky: [], ends: [], open: { ...open, faults: [{ text: 'ReferenceError: lamps is not defined', times: 2, step: 0 }], missing: ['tune.js'] } });
  assert.match(bad, /- While it opened, the page reported 2 faults: ReferenceError: lamps is not defined\.\n- Files the page wanted and did not get: tune\.js\./);
  assert.match(section({ ...seen, open: { ...open, stuck: 0 } }), /the page stopped answering while it was opening\. Nothing else could be tried\.$/);
});

async function bench(real = false) {
  const rig = await makeRig({ delay: 5 });
  const brain = rig.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2', '--words', '5']), ctx: 32_768 } }).row.id;
  const dir = tmpDir('first-look'), ws = rig.core.workspaces.add(dir, true).id, core = rig.core, runs: string[][] = [];
  // Stand-in: a page runner whose answers the test sets by the steps it is handed.
  const state = { answer: (_steps: string[], _signal: AbortSignal, _longest?: number): Trial | Promise<Trial> => trial(view('', null)) };
  if (real) core.parts.pages.room = command;
  else {
    core.tools.unregister('try_page');
    core.tools.register({ name: 'try_page', title: 'Try', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => 'Tried it' });
    core.parts.pages = { room: ['stand-in'], find: () => ({ id: ws, path: dir }), trial: async (_w: unknown, p: string, steps: any[], ctx: any, _pics: boolean, longest?: number) => { if (!fs.existsSync(path.join(dir, p))) throw new Error('there is no such file'); const s = steps.map(x => `${x.do} ${x.text}`); runs.push(s); return { start: p, trial: await state.answer(s, ctx.signal, longest) }; } };
  }
  const titles: string[] = []; core.jobs.on('job', (j: any) => { if (j.tool?.own && !titles.includes(j.tool.title)) titles.push(j.tool.title); });
  const send = (content: string) => core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace' });
  // "say what Atlas tried" makes the stand-in model repeat that part of what it was told.
  const ask = async (content: string) => { const j = await finished(core, send(content + ' Then say what Atlas tried.').id, 60_000); return String(j.messages.findLast((m: any) => m.role === 'assistant')?.content ?? j.partial); };
  return { rig, core, dir, ws, send, ask, runs, state, titles };
}
// A page whose keys change only a label, as the real one did; after the space bar they work.
const answers = (steps: string[]): Trial => {
  if (!steps.length) return trial({ ...view('Pattern 1 SECRETWORD', null), buttons: ['Play', 'Stop', 'Reset', 'Faster'] });
  if (steps[0] === 'press Space') return trial(view('Pattern 1', null), view('Pattern 1', 1.4, { sound: { heard: true, now: 1, later: 0, notes: [] } }), ...steps.slice(1).map((_, i) => view(`Pattern ${i}`, 2)));
  if (steps[0] === 'click Faster') return trial(view('Pattern 1', null), view('Pattern 1', 3));
  return trial(view('Pattern 1', null), ...steps.map((_, i) => view(steps[0] === 'click Play' ? 'Pattern 1' : `Pattern ${i + 2}`)));
};

test('before the first round the model is told what Atlas measured, the person sees that it is trying, and nothing of it is logged', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.dir, 'lights.html'), '<p>Pattern 1</p>'); b.state.answer = answers;
    const said = await b.ask(LIGHTS);
    assert.match(said, /^Atlas tried lights\.html before you began/);
    assert.match(said, /- "press 2", "press 3", "press 4", "press 5", "press 1" changed at most a text or a button, and nothing else one can see, on a freshly opened page with nothing else pressed before\. With Space pressed first, each of the keys 1 to 5 changed what one sees\.\n/);
    assert.match(said, /- After "click Play", nothing changed at all\.\n- Each of these changed what one sees: press Space \(sound could be heard\); click "Faster"\.\n- Not pressed, because it may empty or leave the page: "Reset"\.\n- Not pressed, because nothing runs yet on a freshly opened page: "Stop"\./);
    assert.deepEqual(b.runs.map(r => r.join(', ')).sort(), ['', 'click Faster', 'click Play', 'press 2, press 3, press 4, press 5, press 1, press 3, press 1', 'press Space, press 2, press 3, press 4, press 5, press 1, press 3, press 1'], 'each on a page of its own');
    assert.deepEqual(b.titles, ['Atlas is trying the page first']);
    // the same on a page where all of it works: one line
    b.state.answer = s => (s.length ? trial(view('a', null), ...s.map(() => view('b', 4))) : answers(s));
    const fine = await b.ask(LIGHTS); assert.doesNotMatch(fine, /\n/); assert.match(fine, /It opened without faults, and each of these changed what one sees: keys 1 to 5; press Space; click "Play"; click "Faster"\./);
    // a tune that can be heard but has wrong notes is something to repair
    const sung = TUNES[0].parts.map(p => p.notes).join(' ').replace(/\|/g, ' ').split(/\s+/).map((x, i) => (i % 8 === 3 ? 'A4' : x.split(':')[0]));
    b.state.answer = s => (s[0] === 'click Play' ? trial(view('a', null), view('b', 4, { sound: { heard: true, now: 1, later: 9, notes: sung } })) : s.length ? trial(view('a', null), ...s.map(() => view('b', 4))) : answers(s));
    assert.match(await b.ask(LIGHTS), /- Click "Play" changed what one sees\. Compared with Jingle Bells, \d of 51 notes are wrong: note 4 is A4 and should be E4[^\n]*how_to "tune-jingle-bells"/);
    b.state.answer = s => (s.length ? trial(view('a', null), ...s.map(() => view('b', 4))) : answers(s));
    // the file that is open on the screen is the page, and what stands in it is not read as the request
    fs.writeFileSync(path.join(b.dir, 'other.html'), '<p>x</p>'); let n = b.runs.length;
    assert.match(await b.ask('It does not work.\n\nThis is the file other.html:\n\n```html\n<p>keys 1 to 5 and the space bar in lights.html</p>\n```\n\nIf you change the file, change it in the workspace with your file tools.'), /^Atlas tried other\.html[^]*click "Play"; click "Faster"/); assert.equal(b.runs.length, n + 3, 'the page as it opens and its two buttons');
    // a new page, a question, two pages and nobody says which, a folder that is look only, a PC without the room: nothing is opened
    n = b.runs.length;
    for (const no of ['Make snow.html: a page with falling snow and a Play button.', 'Why does the Play button in lights.html not work?', 'Something is broken, repair it.']) assert.equal(await b.ask(no), 'Atlas tried nothing.', no);
    b.core.workspaces.update(b.ws, { write: false }); assert.equal(await b.ask(LIGHTS), 'Atlas tried nothing.'); b.core.workspaces.update(b.ws, { write: true });
    b.core.parts.pages.room = null; assert.equal(await b.ask(LIGHTS), 'Atlas tried nothing.'); b.core.parts.pages.room = ['stand-in'];
    assert.equal(b.runs.length, n); assert.equal(b.titles.length, 1);
    // a page that cannot be opened: the answer is written all the same
    b.state.answer = () => { throw new Error('The page could not be opened in the closed room.'); };
    assert.equal(await b.ask(LIGHTS), 'Atlas tried nothing.');
    await sleep(150); const log = fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8');
    assert.match(log, /tried the page first \{"trials":5,"told":\d+,"ms":\d+,"stopped":false\}/); assert.doesNotMatch(log, /SECRETWORD|Pattern|lights\.html|Christmas|press 2|Faster|changed at most/, 'nothing of the request, the page or the section is written to the log');
  } finally { await b.rig.close(); }
});

test('a page that was written is tried again by Atlas, only for what the request names, and small changes only while something is dead', async () => {
  const b = await bench();
  try {
    for (const t of ['write_file', 'edit_file']) b.core.tools.setPolicy(t, 'allow');
    let k = 0; const write = (p: string) => `use write_file ${JSON.stringify({ path: p, content: `<p>one two</p><!-- ${'x'.repeat(++k)} -->` })}`, edit = (from: string, to: string) => `use edit_file ${JSON.stringify({ path: 'show.html', find: from, replace: to })}`;
    const told = async (words: string, ...c: string[]) => { const j = await finished(b.core, b.send([words, ...c, 'report'].join(' then ')).id, 60_000); return j.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string); };
    const NEW = 'Make show.html: lights where keys 1 to 5 switch the patterns and the space bar starts them, with a Play button.';
    let looks = 0; const works = (s: string[]) => (s.length ? trial(view('a', null), ...s.map(() => view('b', 4))) : answers(s));
    // dead when written, still dead after the first small change, repaired by the second; a third is not looked at any more
    b.state.answer = s => { if (!s.length) looks++; return looks < 3 ? answers(s) : works(s); };
    let t = await told(NEW, write('show.html'), edit('one', '1'), edit('two', '2'), edit('1', '3'));
    assert.match(t[0], /^Created the file show\.html[^]*not been tried yet[^]*\n\nAtlas tried show\.html as it is now[^]*"press 2", [^]*changed at most a text or a button[^]*With Space pressed first, each of the keys 1 to 5 changed[^]*After "click Play", nothing changed at all[^]*Repair what did nothing or reported a fault before anything else/);
    assert.match(t[1], /changed at most a text or a button/); assert.match(t[2], /Atlas tried show\.html as it is now[^]*each of these changed what one sees: keys 1 to 5; press Space; click "Play"/); assert.doesNotMatch(t[3], /Atlas tried/);
    assert.deepEqual(b.runs.at(-1), ['press 1', 'press 2', 'press 3', 'press 4', 'press 5', 'press Space', 'click Play'], 'after a small change only one quick look for breaks');
    // a small change breaks the page that worked: said at once, and once more when it is repaired
    let quick = 0; b.state.answer = s => { const all = works(s); return s[0] === 'press 1' && ++quick < 3 ? { ...all, faults: [{ text: 'TypeError: b.x is undefined (line 9)', times: 40, step: 7 }] } : all; };
    t = await told(NEW, write('show.html'), edit('one', '1'), edit('two', '2'), edit('1', '3'), edit('2', '4'));
    assert.match(t[1], /THE PAGE BREAKS at click "Play": TypeError: b\.x is undefined \(line 9\)\. It did not at the last look/); assert.match(t[2], /THE PAGE BREAKS/); assert.doesNotMatch(t[2], /It did not/); assert.match(t[3], /does not break any more/); assert.doesNotMatch(t[4], /Atlas (?:tried|pressed)/);
    assert.ok(!b.runs.some(r => /Faster|Reset|Stop/.test(r.join())), 'only what the request names');
    // no key is named: nothing is opened. And never more than four times in one answer.
    let n = b.runs.length; t = await told('Make plain.html: our opening hours.', write('plain.html')); assert.doesNotMatch(t[0], /Atlas tried/); assert.equal(b.runs.length, n);
    b.state.answer = answers; t = await told(NEW, ...Array.from({ length: 5 }, () => write('show.html'))); assert.deepEqual(t.map(x => /Atlas tried/.test(x)), [true, true, true, true, false]);
    // three changes asked for in one go: only the last of them is followed by a look, also when the first wrote the page anew
    b.state.answer = answers; n = b.runs.length;
    const call = (id: string, name: string, p = 'show.html') => ({ id, name, args: { path: p } }), job: any = { id: 'inone', workspaceId: b.ws, messages: [{ role: 'user', content: NEW }, { role: 'assistant', content: '', toolCalls: [call('a', 'write_file'), call('b', 'edit_file', './show.html'), call('c', 'edit_file', 'other.css')] }] };
    b.core.jobs.live.set(job.id, job);
    try {
      const after = (whole: boolean) => b.core.parts.firstLook.after({ userId: 'owner', isOwner: true, jobId: job.id, space: 'workspace', signal: new AbortController().signal, workspaceId: b.ws }, 'show.html', whole);
      assert.equal(await after(true), ''); assert.equal(b.runs.length, n); job.messages.push({ role: 'tool', toolCallId: 'a', name: 'write_file', content: 'x' });
      assert.match(await after(false), /^Atlas tried show\.html as it is now/);
      // the keys stay dead and the looks are used up: from then on the checks of the list say what works, after every change
      job.id = 'dead'; job.messages = [{ role: 'user', content: NEW }]; job.plan = [{ what: 'x', done: false }]; b.core.jobs.live.set(job.id, job); let lists = 0; b.core.parts.plan.again = async () => { lists++; return 'THE LIST'; };
      const said: string[] = []; for (let i = 0; i < 6; i++) said.push(await after(true));
      assert.deepEqual(said.map(x => [/at most a text/.test(x), /THE LIST/.test(x)]), [...Array(4).fill([true, false]), ...Array(2).fill([false, true])]); assert.equal(await after(false), 'THE LIST'); assert.equal(lists, 3);
    } finally { b.core.jobs.live.delete('inone'); b.core.jobs.live.delete('dead'); }
  } finally { await b.rig.close(); }
});

test('Stop ends the look at once, and at the time limit what is there is used', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.dir, 'lights.html'), '<p>Pattern 1</p>');
    // a room that never answers: only Stop or the limit ends a trial, as in try-page.ts
    const hang = (signal: AbortSignal, longest = 1e9) => new Promise<Trial>((_, no) => { const t = setTimeout(() => no(new Error('The trial took too long and was ended.')), longest); signal.addEventListener('abort', () => { clearTimeout(t); no(new Error('Stopped.')); }); });
    b.state.answer = (_s, signal, longest) => hang(signal, longest);
    const job = b.send(LIGHTS); await until(() => b.runs.length >= 3, 8000, 'the trials to start');
    const at = Date.now(); await b.core.jobs.stopJob(job.id); const j = await finished(b.core, job.id, 5000);
    assert.equal(j.result, 'stopped'); assert.ok(Date.now() - at < 1500, `it took ${Date.now() - at} ms`); assert.equal(j.tool, undefined);
    assert.equal(j.messages.some((m: any) => m.role === 'assistant'), false, 'the model was not asked');
    // the limit: the page opened, the keys never came back, and the buttons could not be started any more
    b.core.parts.firstLook.limit = b.core.parts.firstLook.keysLimit = 700; b.runs.length = 0;
    b.state.answer = (s, signal, longest) => (s.length ? hang(signal, longest) : sleep(600).then(() => answers(s)));
    const began = Date.now(), said = await b.ask(LIGHTS);
    assert.match(said, /^Atlas tried lights\.html[^]*It opened without faults\.[^]*No time was left to try: [^\n]*click "Play"[^\n]*keys 1 to 5/); assert.ok(Date.now() - began < 4000, `it took ${Date.now() - began} ms`);
    assert.equal(b.runs.length, 3, 'no trial is started that could not end in time');
  } finally { await b.rig.close(); }
});

// Keys change only a label until the space bar was pressed once (bad), or work from the start (good).
const SHOW = (ok: boolean) => `<!doctype html><body style="background:#111;color:#eee"><p id=l>Pattern 1</p><div id=row></div><button id=go>Play</button> <button id=halt>Stop</button> <button id=wipe>Reset</button><script>
  let pattern = 1, on = ${ok}, c, timer;
  for (let i = 0; i < 8; i++) { const d = document.createElement('div'); d.style.cssText = 'display:inline-block;width:60px;height:60px;margin:6px;border-radius:50%;background:#333'; row.append(d); }
  const draw = () => { if (on) [...row.children].forEach((d, i) => { d.style.background = (i + pattern) % (pattern + 1) ? '#333' : ['red', 'lime', 'blue', 'gold', 'white'][pattern - 1]; }); };
  const note = () => { const o = c.createOscillator(); o.frequency.value = 440; o.connect(c.destination); o.start(); o.stop(c.currentTime + .25); };
  const start = () => { on = true; draw(); c ??= new AudioContext(); note(); clearInterval(timer); timer = setInterval(note, 300); };
  addEventListener('keydown', e => { if (e.key >= '1' && e.key <= '5') { pattern = +e.key; l.textContent = 'Pattern ' + pattern; draw(); } if (e.key === ' ') start(); });
  go.onclick = ${ok ? 'start' : '() => {}'}; halt.onclick = () => clearInterval(timer); wipe.onclick = () => { document.body.textContent = ''; };
</script>`;

test('on real pages: keys that change only a label until Space is pressed are told to the model, and a page that works gets one line', { skip: canTry ? false : 'no window can be opened here', timeout: 110_000 }, async () => {
  const b = await bench(true);
  try {
    fs.writeFileSync(path.join(b.dir, 'lights.html'), SHOW(false));
    let at = Date.now(); const said = await b.ask(LIGHTS), took = Date.now() - at;
    assert.match(said, /- "press 2", "press 3", "press 4", "press 5", "press 1" changed at most a text or a button, and nothing else one can see, on a freshly opened page with nothing else pressed before\. With Space pressed first, each of the keys 1 to 5 changed what one sees\./);
    assert.match(said, /- After "click Play", nothing changed at all\./); assert.match(said, /Each of these changed what one sees: press Space \(sound could be heard\)\./);
    assert.match(said, /Not pressed, because it may empty or leave the page: "Reset"\./); assert.match(said, /Not pressed, because nothing runs yet on a freshly opened page: "Stop"\./);
    assert.ok(said.length <= 1200, String(said.length)); assert.ok(took < 30_000, `it took ${took} ms`);
    fs.writeFileSync(path.join(b.dir, 'lights.html'), SHOW(true));
    const fine = await b.ask(LIGHTS);
    assert.doesNotMatch(fine, /\n/); assert.match(fine, /It opened without faults, and each of these changed what one sees: keys 1 to 5; press Space \(sound could be heard\); click "Play" \(sound could be heard\)\./);
  } finally { await b.rig.close(); }
});

test('a file too long to be written anew in the room that is left is named before the round', async () => {
  const b = await bench(true);
  try {
    fs.writeFileSync(path.join(b.dir, 'lights.html'), '<p>' + 'x'.repeat(20_000)); const fileLong = b.core.parts.pages.long;
    assert.match(fileLong({ workspaceId: b.ws }, 6000), /lights\.html is about 6251 tokens long, and there is room for about 6000[^]*edit_file/);
    assert.equal(fileLong({ workspaceId: b.ws }, 20_000), ''); assert.equal(fileLong({ workspaceId: 'gone' }, 10), '');
  } finally { await b.rig.close(); }
});
