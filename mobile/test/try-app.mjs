// Uses the real app the way a person does, against a pretend Atlas PC: a wrong address, a PC that is closed, joining with
// a pasted message, asking, the menu, the keyboard, saving files, going back, and opening the app again.
//   node test/try-app.mjs linux <program> <folder for pictures> [address]     (needs WebKitWebDriver and a screen, such as xvfb-run)
//   node test/try-app.mjs android <folder for pictures> [address]             (a debug build, installed on a running emulator)
//   node test/try-app.mjs ios <folder for pictures> [address]                 (built with --features trial, installed on a running simulator)
//   node test/try-app.mjs line <program> <folder for pictures> [address]      (the way of the iPhone trial, on a computer; takes no pictures)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import readline from 'node:readline';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const [kind, ...rest] = process.argv.slice(2);
const program = kind === 'linux' || kind === 'line' ? path.resolve(rest.shift()) : '', pictures = path.resolve(rest.shift()), address = rest.shift();
const APP = 'com.atlasaicommand.mobile';
fs.mkdirSync(pictures, { recursive: true });

// Android closes an app together with Google Play services when it uses something of theirs, and web pages do. On a new emulator they
// start over at any moment. That says nothing about this app, so the whole trial then begins anew, as with a new phone. Android's own
// record has to say that this was the reason; everything else that ends the app stays a failure.
const ANEW = 75, RUNS = 3, turn = Number(process.env.ATLAS_TRIAL_TURN ?? 0);
if (kind === 'android' && !turn) {
  for (let i = 1; ; i++) {
    const { status } = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, ATLAS_TRIAL_TURN: String(i) } });
    if (status !== ANEW) process.exit(status ?? 1);
    if (i === RUNS) { console.log(`Google Play services ended the app in each of ${RUNS} runs.`); process.exit(1); }
    console.log(`\nGoogle Play services ended, and Android closed the app with them (DEPENDENCY DIED). The trial begins anew: run ${i + 1} of ${RUNS}.\n`);
    execFileSync('adb', ['shell', 'pm', 'clear', APP], { stdio: 'inherit' });
  }
}

/** Why the app ended, each time, as Android wrote it down. The trial itself ends it with force-stop, which is USER_REQUESTED. */
const ends = () => {
  const adb = (...a) => execFileSync('adb', ['shell', ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return (Number(adb('getprop', 'ro.build.version.sdk')) < 30 ? '' : adb('dumpsys', 'activity', 'exit-info', APP)).split(/(?=ApplicationExitInfo #)/).slice(1);
};
// 4 and 5: it crashed. 6: it hung.
const crashes = () => ends().filter(e => /reason=[456] \(/.test(e));
const byGoogle = () => ends().filter(e => e.includes(` process=${APP} `) && /reason=12 \(DEPENDENCY DIED\)/.test(e) && /com\.google\.android\.gms/.test(e)).map(e => /timestamp=(\S+ \S+)/.exec(e)?.[1]);
const before = new Set(kind === 'android' ? byGoogle() : []);
/** Has Android closed the app together with Google Play services during this run, and did nothing of the app break down? */
const outside = () => { try { return kind === 'android' && byGoogle().some(at => !before.has(at)) && !crashes().length; } catch { return false; } };

const DONE = Symbol('nothing more to try'), OLDEST = 85;   // the same number as in app/old.js
async function until(what, look, ms = 30_000) {
  if (kind === 'ios') ms *= 5;             // a simulator on a busy Mac at GitHub can be very slow
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await look(); if (last) return last; } catch (e) { last = e.message; } await sleep(200); }
  throw new Error(`Waited in vain for: ${what}. Last: ${JSON.stringify(last)}`);
}

/** The app on a computer, through WebKit's own driver. */
async function linux() {
  const port = 47990, base = `http://127.0.0.1:${port}`;
  const driver = spawn('WebKitWebDriver', [`--port=${port}`], { stdio: 'ignore', env: { ...process.env, TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true' } });
  const call = async (method, p, body) => {
    const r = await fetch(base + p, { method, body: body && JSON.stringify(body) }), j = await r.json();
    if (!r.ok) throw new Error(j.value?.message ?? `code ${r.status}`);
    return j.value;
  };
  await until('the driver', () => call('GET', '/status'));
  let id;
  const open = async () => { id = (await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: program } } } })).sessionId; };
  const close = () => call('DELETE', `/session/${id}`);
  await open();
  return {
    run: js => call('POST', `/session/${id}/execute/async`, { script: `const done = arguments[arguments.length - 1]; (async () => { ${js} })().then(v => done(v ?? null), e => done('failed: ' + (e?.message ?? e)));`, args: [] }),
    picture: async name => fs.writeFileSync(path.join(pictures, `${name}.png`), Buffer.from(await call('GET', `/session/${id}/screenshot`), 'base64')),
    again: async () => { await close(); await sleep(500); await open(); },
    end: async () => { await close().catch(() => {}); driver.kill(); },
  };
}

/** The app on an emulator, through the debugging line of Android's web view. */
async function android() {
  const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let line, n = 0; const waiting = new Map();
  const start = async () => {
    adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`);
    const pid = await until('the app to run', () => adb('shell', 'pidof', APP).trim());
    adb('forward', 'tcp:47991', `localabstract:webview_devtools_remote_${pid}`);
    const page = await until('its page', async () => (await (await fetch('http://127.0.0.1:47991/json')).json()).find(p => p.type === 'page'), 90_000);
    line = new WebSocket(page.webSocketDebuggerUrl); await once(line, 'open');
    line.addEventListener('message', m => { const j = JSON.parse(m.data); waiting.get(j.id)?.(j); waiting.delete(j.id); });
  };
  const pids = () => { try { return adb('shell', 'pidof', APP).trim(); } catch { return ''; } };
  const ended = () => {
    console.log('Why the app ended:\n' + ends().map(e => e.replace(/\s+/g, ' ').slice(0, 500)).join('\n'));
    console.log(adb('shell', 'logcat -d -b crash -v time | tail -80; logcat -d -b main,system,events -v time | grep -E "am_proc_died|am_kill|am_crash|am_anr|lowmemorykiller|lmkd|RustStdoutStderr|has died|F libc|F DEBUG|/libc *\\(|/DEBUG *\\(" | tail -60'));
  };
  const front = () => adb('shell', 'dumpsys window | grep mCurrentFocus').trim();
  const stop = () => { line.close(); adb('shell', 'am', 'force-stop', APP); };
  const tell = async (method, params) => {
    const id = ++n;
    line.send(JSON.stringify({ id, method, params }));
    const j = await Promise.race([new Promise(r => waiting.set(id, r)), sleep(15_000, null, { ref: false }).then(() => { throw new Error('the page gave no answer'); })]);
    if (j.error || j.result.exceptionDetails) throw new Error(JSON.stringify(j.error ?? j.result.exceptionDetails));
    return j.result;
  };
  await start();
  return {
    adb,
    tell,
    run: async js => (await tell('Runtime.evaluate', { expression: `(async () => { ${js} })().catch(e => 'failed: ' + (e && e.message || e))`, awaitPromise: true, returnByValue: true, userGesture: true })).result.value,
    /** Where the page begins on the screen: under the clock. */
    corner: () => {
      let all = ''; try { all = adb('exec-out', 'uiautomator', 'dump', '/dev/tty'); } catch { /* the other way, then */ }
      const at = /class="android\.webkit\.WebView"[^>]*?bounds="\[(\d+),(\d+)\]/.exec(all) ?? /RustWebView\{[^}]*? (\d+),(\d+)-\d+,\d+/.exec(adb('shell', 'dumpsys', 'activity', 'top'));
      return at ? [Number(at[1]), Number(at[2])] : [0, 0];
    },
    keyboard: () => /InputShown=true/.test(adb('shell', 'dumpsys', 'input_method')),
    picture: async name => fs.writeFileSync(path.join(pictures, `${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 })),
    // The way a person does it: first the home screen, then the app is swiped away.
    // A busy emulator shows the home screen late. If the app is started before that, the home screen then covers it, and the page is paused.
    again: async () => {
      adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
      await until('the home screen', () => /launcher/i.test(front()), 60_000);
      await sleep(2000); stop(); await sleep(1000); await start();
      const running = pids();
      await until('the app to stay in front', async () => {
        for (let i = 0; i < 5; i++) {
          if (!front().includes(APP)) {
            console.log('Something else came in front, so the app is opened once more:', front(), '| the app was running:', running, '| now:', pids() || 'not running');
            ended(); line.close(); await start();       // it may be a new program by now, with a page of its own
            return false;
          }
          await sleep(1000);
        }
        return true;
      }, 90_000);
    },
    front,
    ended,
    /** Leaves the app the way a person does, and it goes on behind the home screen. */
    leave: async () => { adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await until('the home screen', () => !front().includes(APP), 60_000); },
    /** Opens it again without ending it first: the same program, and the same page. */
    back: async () => { adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`); await until('the app in front', () => front().includes(APP), 60_000); },
    pids,
    crashes,
    end: async () => { stop(); },
  };
}

/** The app on an iPhone simulator, through src-tauri/src/trial.rs. */
async function ios() {
  const simctl = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8' });
  const server = net.createServer().listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = String(server.address().port);
  let line, answers, child;
  const start = async () => {
    const came = once(server, 'connection');
    if (kind === 'ios') execFileSync('xcrun', ['simctl', 'launch', 'booted', APP], { env: { ...process.env, SIMCTL_CHILD_ATLAS_TRIAL: port } });
    else child = spawn(program, { stdio: 'inherit', env: { ...process.env, ATLAS_TRIAL: port } });
    [line] = await Promise.race([came, sleep(400_000, null, { ref: false }).then(() => { throw new Error('the app did not start'); })]);
    answers = readline.createInterface({ input: line })[Symbol.asyncIterator]();
  };
  const now = async js => { line.write(JSON.stringify(js) + '\n'); const { value, done } = await answers.next(); if (done) throw new Error('the app has ended'); const v = JSON.parse(value); return v ? JSON.parse(v) : undefined; };
  const stop = () => { line.destroy(); if (child) child.kill(); else simctl('terminate', 'booted', APP); };
  await start();
  let n = 0;
  return {
    run: async js => {
      const id = ++n;
      await now(`(async () => { ${js} })().then(v => { window.atlasTried = { id: ${id}, v: v ?? null }; }, e => { window.atlasTried = { id: ${id}, v: 'failed: ' + e.message }; }); 1`);
      return (await until('an answer from the page', () => now(`window.atlasTried && window.atlasTried.id === ${id} ? window.atlasTried : null`), 15_000)).v;
    },
    picture: async name => { if (kind === 'ios') simctl('io', 'booted', 'screenshot', path.join(pictures, `${name}.png`)); },
    documents: kind === 'ios' && path.join(simctl('get_app_container', 'booted', APP, 'data').trim(), 'Documents'),
    again: async () => { stop(); await sleep(1500); await start(); },
    end: async () => { stop(); server.close(); },
  };
}

const pc = spawn(process.execPath, [path.join(import.meta.dirname, 'pretend-pc.ts'), ...(address ? [address] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
let app;
try {
  let said = ''; for await (const part of pc.stdout) { said += part; if (/\{.*\}\n/.test(said)) break; }
  const { link, side } = JSON.parse(/\{.*\}/.exec(said)[0]), host = new URL(link).host;
  const ask = async p => (await fetch(`http://127.0.0.1:${side}/${p}`)).text();
  app = await (({ linux, android, ios, line: ios })[kind]());
  // An error in the page is an error here too. As words it would count as a yes, for example while a page is still loading.
  const run = async js => { const v = await app.run(js); if (typeof v === 'string' && v.startsWith('failed: ')) throw new Error(v.slice(8)); return v; };
  const step = words => console.log(`✓ ${words}`);
  const connect = text => run(`document.getElementById('link').value = ${JSON.stringify(text)}; document.getElementById('add').requestSubmit();`);
  const problem = () => run(`const p = document.getElementById('problem'); return !p.hidden && p.textContent;`);

  const web = Number(/ Chrome\/(\d+)/.exec(await until('the web view', () => run('return navigator.userAgent')))?.[1] ?? 999);
  if (web < OLDEST) {
    await until('words about an old web view', () => run(`const p = document.getElementById('problem'); return !p.hidden && /Android System WebView/.test(p.textContent);`));
    await app.picture('1-too-old');
    console.log(`✓ With web view ${web} the app says that it has to be updated first`);
    throw DONE;
  }

  // What follows is in parts: when one fails, the others are still tried, so that one run tells as much as it can.
  let failed = 0;
  const part = async (name, what) => {
    try { await what(); } catch (e) {
      if (outside()) { console.log(`${name}: ${e.message}`); throw e; }
      failed++; console.log(`✗ ${name}: ${e.message}`); await look(name);
      await app.again().catch(x => console.log('It did not start again:', x.message));
    }
  };
  /** Everything that helps to see why, in the log itself. It is all from a pretend PC. */
  const look = async name => {
    console.log('What the PC was asked last:', JSON.parse(await ask('asked')).slice(-40).join(', '));
    console.log('On the page:', await run(`const seen = id => { const e = document.getElementById(id); return id + (e ? e.hidden ? ' hidden' : ' shown' : ' missing'); };
      const hello = await Promise.race([fetch('/api/hello').then(async r => r.status + ' ' + (await r.text()).slice(0, 200), e => 'failed: ' + e.message), new Promise(r => setTimeout(r, 5000, 'no answer in 5 seconds'))]);
      return [location.href, document.visibilityState, document.hasFocus() ? 'has focus' : 'no focus', ...['join', 'room', 'ask'].map(seen), document.getElementById('status')?.textContent, document.getElementById('problem')?.textContent, 'hello: ' + hello].join(' | ');`).catch(x => x.message));
    if (app.adb) console.log(app.adb('shell', 'dumpsys activity activities | grep -E "ResumedActivity|isSleeping" | head -8; dumpsys window | grep -E "mCurrentFocus|mFocusedApp" | head -4; uptime; top -b -n 1 -m 8 | tail -10'));
    await app.picture(`failed-${name}`).catch(() => {});
    // The pictures cannot be fetched from everywhere, the log can.
    if (app.adb) console.log(`picture of ${name}: ${fs.readFileSync(path.join(pictures, `failed-${name}.png`)).toString('base64')}`);
  };

  await until('the first page', () => run(`return !document.getElementById('add').hidden && document.fonts.status === 'loaded'`));
  await sleep(700);          // it is drawn a moment later
  await app.picture('1-first');
  step('The app starts with its own page');

  await connect('http://8.8.8.8:47800/');
  assert.match(await until('a word about the address', problem), /private network/);
  await connect(`http://${new URL(link).hostname}:47801/`);
  assert.match(await until('a word about a closed PC', problem), /does not let people in/);
  await app.picture('2-problem');
  step('It says in words why a public address and a closed PC do not work');

  const code = await ask('code');
  await connect(`Hi! Open ${link}\nCode: ${code.toLowerCase()}`);
  await until('the page of the PC', () => run(`return location.href === ${JSON.stringify(link)} && document.getElementById('code').value === ${JSON.stringify(code)}`));
  await app.picture('3-join');
  step('A pasted message opens the PC and fills in the code');

  const refused = await run(`const i = window.__TAURI_INTERNALS__; if (!i) return 'no line to the app'; try { await i.invoke('look', { pc: '${host}' }); return 'IT WAS ANSWERED'; } catch (e) { return 'refused: ' + String(e).split('\\n')[0]; }`);
  assert.doesNotMatch(String(refused), /ANSWERED/); assert.match(String(refused), /refused|no line/);
  await run(`setTimeout(() => { location.href = 'http://1.1.1.1/'; }, 0);`); await sleep(1500);
  assert.equal(await run('return location.href'), link);
  await run(`window.open('http://1.1.1.1/');`); await sleep(500);
  assert.equal(await run('return location.href'), link);
  step(`The page of a PC can not call the app (${refused}), and can not lead it elsewhere`);

  await run(`document.getElementById('join-form').requestSubmit();`);
  await until('the room', () => run(`return !document.getElementById('room').hidden && document.getElementById('brain').options.length > 0`));
  await run(`const o = [...document.getElementById('brain').options].find(o => o.text.startsWith('Text 1GB')); document.getElementById('brain').value = o.value;
    document.getElementById('text').value = 'use give_file {"name":"hello.txt","content":"from the PC"}'; document.getElementById('ask').requestSubmit();`);
  await until('the answer with its file', () => run(`return !!document.querySelector('.files a[download]') && document.getElementById('stop').hidden`));
  await app.picture('4-file');
  step('Joined, asked, and got an answer with a file');

  const asking = text => run(`document.getElementById('text').value = ${JSON.stringify(text)}; document.getElementById('text').dispatchEvent(new Event('input')); document.getElementById('ask').requestSubmit();`);
  await part('answer', async () => {
    await asking('use write_out {}');
    await until('an answer with bold words, a list, a table and code', () => run(`const all = document.querySelectorAll('.say.atlas'), last = all[all.length - 1];
      return document.getElementById('stop').hidden && ['h2, h3, h4', 'strong', 'ol li', 'table td', 'pre'].every(s => last.querySelector(s)) && !/\\*\\*|\`\`\`|^#/m.test(last.textContent);`));
    await sleep(500); await app.picture('4-answer');
    step('An answer is drawn with its headings, bold words, lists, tables and code');
  });

  await part('room', async () => {
    const { talk, all, wide } = await run(`return { talk: document.getElementById('talk').getBoundingClientRect().height, all: innerHeight, wide: document.documentElement.scrollWidth - innerWidth };`);
    assert.ok(talk >= all * 0.6, `the conversation has only ${Math.round(talk)} of ${all} px`); assert.ok(wide <= 0, `the page is ${wide} px too wide`);
    step(`The conversation has most of the screen: ${Math.round(100 * talk / all)}%`);
  });

  await part('menu', async () => {
    await run(`document.getElementById('menu-open').click();`);
    await until('the menu', () => run(`const m = document.getElementById('menu'); return m.hasAttribute('open') && m.getBoundingClientRect().height > 0 && document.getElementById('sign-out').getBoundingClientRect().height >= 44;`));
    await sleep(500); await app.picture('menu');
    assert.equal(await run(`return window.atlasBack();`), true); assert.equal(await run(`return document.getElementById('menu').hasAttribute('open');`), false);
    assert.equal(await run(`return window.atlasBack();`), false, 'with nothing open the way back is the list');
    step('The menu opens, and the way back closes it');
  });

  if (app.adb) await part('keyboard', async () => {
    app.adb('shell', 'settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '1');
    const before = await run(`return visualViewport.height;`), [left, top] = app.corner();
    const [x, y, dots] = await run(`const r = document.getElementById('text').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, devicePixelRatio];`);
    app.adb('shell', 'input', 'tap', String(Math.round(left + x * dots)), String(Math.round(top + y * dots)));
    const focused = () => run(`return document.activeElement === document.getElementById('text');`);
    if (!await until('the finger in the field', focused, 10_000).catch(() => false)) {
      console.log(`A touch at ${left}+${x}, ${top}+${y} (times ${dots}) did not reach the field, so the page is touched from within.`);
      await app.tell('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await app.tell('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await until('the finger in the field', focused, 10_000);
    }
    if (!await until('the keyboard', app.keyboard, 30_000).catch(() => false)) { console.log('No keyboard came on this emulator, so what it does to the page was not looked at.'); return; }
    const small = await until('the page to make room for the keyboard', () => run(`const v = visualViewport, a = document.getElementById('ask').getBoundingClientRect(), b = document.querySelector('header.bar').getBoundingClientRect();
      return v.height < ${before} - 80 && a.bottom <= v.offsetTop + v.height + 1 && a.top > b.bottom && b.top >= v.offsetTop - 1 && Math.round(v.height);`)).catch(async e => {
      throw new Error(`${e.message} ${await run(`const v = visualViewport, a = document.getElementById('ask').getBoundingClientRect(); return JSON.stringify({ before: ${before}, now: v.height, from: v.offsetTop, inner: innerHeight, field: [a.top, a.bottom] });`)}`);
    });
    await sleep(500); await app.picture('keyboard');
    app.adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await until('the keyboard to go', () => run(`return visualViewport.height > ${before} - 40 && location.href === ${JSON.stringify(link)};`));
    step(`With the keyboard open the field to type in stands right above it (${Math.round(before)} px, then ${small})`);
  });

  if (app.adb) {
    const saved = name => until(`${name} in Downloads`, () => { const t = app.adb('shell', 'cat', `/sdcard/Download/${name}`); return t.includes('No such file') ? '' : t; });
    app.adb('shell', 'rm', '-f', '/sdcard/Download/hello.txt', '/sdcard/Download/script.py');
    await run(`document.querySelector('.files a[download]').click();`);
    assert.equal(await saved('hello.txt'), 'from the PC');
    await run(`save('script.py', 'print("größe")\\n');`);
    assert.equal(await saved('script.py'), 'print("größe")\n');
    await app.picture('5-saved');
    step('A file from the PC and code from an answer are saved in Downloads');
  }

  if (app.documents) {
    const saved = name => until(`${name} in the Files app`, () => fs.readFileSync(path.join(app.documents, name), 'utf8'));
    await run(`document.querySelector('.files a[download]').click();`);
    assert.equal(await saved('hello.txt'), 'from the PC');
    await run(`save('script.py', 'print("größe")\\n');`);
    assert.equal(await saved('script.py'), 'print("größe")\n');
    await app.picture('5-saved');
    step('A file from the PC and code from an answer are saved for the Files app');
  }

  await run(`setTimeout(() => document.getElementById('atlas-pcs').click(), 500);`);
  await until('the list', () => run(`return document.querySelector('li.pc .where')?.textContent === ${JSON.stringify(host)} && !document.getElementById('pcs').hidden`));
  await sleep(1500);
  assert.ok(await run(`return !!document.querySelector('li.pc')`), 'coming back does not open the PC again by itself');
  await app.picture('6-list');
  step('The way back leads to the list');

  await app.again();
  await until('the PC, still signed in', () => run(`return location.href === ${JSON.stringify(link)} && !document.getElementById('room').hidden && document.getElementById('who-name').textContent === 'Sam'`), 60_000);
  step('Opened again, the app goes straight to the PC and is still signed in');
  assert.ok(JSON.parse(await ask('asked')).includes('POST /api/join'));

  if (app.adb) await part('back', async () => {
    const back = () => app.adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await run(`document.getElementById('menu-open').click();`); await sleep(500); back();
    await until('the menu to close', () => run(`return location.href === ${JSON.stringify(link)} && !document.getElementById('menu').hasAttribute('open');`));
    back();
    await until('the list', () => run(`return !!document.querySelector('li.pc') && !document.getElementById('pcs').hidden;`)); await sleep(1000);
    back();
    await until('the home screen', () => !app.front().includes(APP));
    await app.again(); await until('the PC', () => run(`return location.href === ${JSON.stringify(link)} && !document.getElementById('room').hidden;`), 60_000);
    step('Android\'s own way back closes the menu, then leads to the list, then out of the app');
  });

  // The owner's own phone: a guest signs out, and the owner's code opens another page.
  await part('owner', async () => {
  const before = JSON.parse(await ask('asked')).length;
  await run(`window.trial = [document.readyState, Math.round(performance.now())]; document.getElementById('sign-out').addEventListener('click', () => window.trial.push('pressed')); document.getElementById('sign-out').click();`);
  await until('the page to join', () => run(`return !document.getElementById('join').hidden`)).catch(async e => {
    console.log('Since the press:', JSON.parse(await ask('asked')).slice(before).join(', ') || 'nothing was asked', '| in the page:', await run(`return JSON.stringify([window.trial ?? 'another page than the one that was pressed', Math.round(performance.now())])`).catch(x => x.message));
    throw e;
  });
  assert.equal(await run(`return document.querySelector('.mg-lamp') === null`), true, 'a guest never sees the page of the owner');
  const own = await ask('phone');
  await run(`document.getElementById('code').value = ${JSON.stringify(own)}; document.getElementById('join-form').requestSubmit();`);
  await until('what Atlas is doing', () => run(`return document.querySelector('.mg-lamp')?.textContent === 'Atlas is running' && document.getElementById('room').hidden`));
  await ask('question');
  await until('the question', () => run(`const b = document.querySelector('.mg-ask .mg-yes'); return !!b && !b.disabled && document.querySelector('.mg-ask .mg-what').textContent === 'npm test'`));
  await app.picture('7-owner');
  // The overview and the conversation are two of its pages. The bar at the bottom leads to each.
  await run(`document.querySelector('[data-tab=chat]').click();`);
  await until('the conversation of the owner', () => run(`return !document.getElementById('room').hidden && !document.querySelector('.mg-lamp').getClientRects().length;`));
  await sleep(500); await app.picture('7-owner-chat');
  await run(`document.querySelector('[data-tab=now]').click();`);
  await until('the overview again', () => run(`return document.getElementById('room').hidden && document.querySelector('.mg-lamp').getClientRects().length > 0;`));
  await run(`document.querySelector('.mg-ask .mg-yes').click();`); await sleep(500);
  assert.equal(await ask('used'), '0', 'one touch is not a yes to a program');
  await run(`document.querySelector('.mg-ask .mg-yes').click();`);
  await until('the yes to arrive', async () => await ask('used') === '1');
  await until('the question to go', () => run(`return !document.querySelector('.mg-ask')`));
  await app.again();
  await until('the owner, still signed in', () => run(`return document.querySelector('.mg-lamp')?.textContent === 'Atlas is running'`), 60_000);
  await app.picture('8-owner');
  // Notifications can only be switched where the app can keep a line open, and that is Android.
  await run(`document.getElementById('menu-open').click();`); await sleep(300);
  assert.equal(await run(`return !!document.getElementById('atlas-notify');`), !!app.adb); await run(`window.atlasBack();`);
  step('With the code for the owner\'s phone it shows what Atlas is doing, answers a question, and stays signed in');
  });

  // At home without Tailscale: the PC encrypts with a certificate of its own, and proves it with the code.
  const toList = async () => { await run(`setTimeout(() => document.getElementById('atlas-pcs').click(), 300);`); await until('the list', () => run(`return location.href !== ${JSON.stringify(link)} && !location.href.startsWith('https://${host}') && !!document.getElementById('pcs') && !document.getElementById('pcs').hidden`)); await sleep(800); };
  const needsCode = () => run(`return !document.getElementById('code-field').hidden && document.getElementById('problem').textContent`);
  const enter = c => run(`document.getElementById('app-code').value = ${JSON.stringify(c)}; document.getElementById('add').requestSubmit();`);
  let home;
  await part('home', async () => {
  await toList();
  home = await ask('home'); assert.equal(home, `https://${host}/`);
  await run(`document.querySelector('li.pc .open').click();`);
  assert.match(await until('the question for a code', needsCode), /certificate of its own/);
  await enter('MINE-AAAA-BBBB-CCCC-DDDD');
  assert.match(await until('a word about a wrong code', async () => { const t = await needsCode(); return /could not prove/.test(t) && t; }), /could not prove/);
  await app.picture('9-code');
  const homeCode = await ask('phone');
  await enter(homeCode.toLowerCase().replaceAll('-', ' '));
  await until('the encrypted page of the PC', () => run(`return location.href === ${JSON.stringify(home)} && document.getElementById('code').value === ${JSON.stringify(homeCode)}`));
  await run(`document.getElementById('join-form').requestSubmit();`);
  await until('what Atlas is doing, at home', () => run(`return document.querySelector('.mg-lamp')?.textContent === 'Atlas is running' && document.getElementById('room').hidden`));
  await app.picture('10-home');
  await ask('question');
  await until('the question to arrive over the encrypted line', () => run(`const b = document.querySelector('.mg-ask .mg-yes'); return !!b && !b.disabled`));
  await run(`document.querySelector('.mg-ask .mg-no').click();`);
  await until('the question to go', () => run(`return !document.querySelector('.mg-ask')`));
  if (app.adb || app.documents) {
    // A file goes its own way, beside the page, so it has to know the certificate as well.
    app.adb?.('shell', 'rm', '-f', '/sdcard/Download/mark.svg');
    await run(`const a = document.createElement('a'); a.href = '/mark.svg'; a.download = 'mark.svg'; document.body.append(a); a.click(); a.remove();`);
    await until('a file over the encrypted line', () => /<svg/.test(app.adb ? app.adb('shell', 'cat', '/sdcard/Download/mark.svg') : fs.readFileSync(path.join(app.documents, 'mark.svg'), 'utf8')));
  }
  await app.again();
  await until('the owner at home, still signed in', () => run(`return location.href === ${JSON.stringify(home)} && document.querySelector('.mg-lamp')?.textContent === 'Atlas is running'`), 60_000);
  step('At home it needs no Tailscale: the code proves the PC, the line is encrypted, and the phone stays signed in');
  });

  // Notifications: the app keeps a line to the PC while something else is in front. Here it is the encrypted one, with the PC's own certificate.
  if (app.adb) await part('notifications', async () => {
    const adb = (...a) => app.adb('shell', ...a);
    const service = () => adb(`dumpsys activity services ${APP}`), watches = () => /ServiceRecord\{[^}]*\.Watch\b/.test(service());
    /** What Android shows of the app, each one with its number (Watch.kt) and its title. */
    const shown = () => adb('dumpsys notification --noredact').split(/(?=NotificationRecord\()/).filter(r => r.startsWith('NotificationRecord(') && r.includes(`pkg=${APP} `))
      .map(r => `${/ id=(-?\d+)/.exec(r)?.[1]}: ${/android\.title=\w+ \((.*)\)/.exec(r)?.[1]} | ${/android\.text=\w+ \((.*)\)/.exec(r)?.[1] ?? ''}`);
    const has = words => () => shown().some(n => n.includes(words)), hasNot = words => () => !shown().some(n => n.includes(words));
    const row = () => run(`const r = document.getElementById('atlas-notify'); return r && r.querySelector('.small').textContent;`);
    const menu = async want => {
      if (!await run(`return document.getElementById('menu').hasAttribute('open');`)) await run(`document.getElementById('menu-open').click();`);
      await until(`"${want}" in the menu`, async () => await row() === want); await sleep(700);
    };
    // Only a touch on the screen counts, so the row is really touched. Where that misses, a key is pressed, which counts as well.
    const press = async done => {
      const [left, top] = app.corner(), [x, y, dots] = await run(`const r = document.getElementById('atlas-notify').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, devicePixelRatio];`);
      adb('input', 'tap', String(Math.round(left + x * dots)), String(Math.round(top + y * dots)));
      if (await until('the touch', done, 10_000).catch(() => false)) return;
      console.log(`A touch at ${left}+${x}, ${top}+${y} (times ${dots}) did nothing, so a key and the page do it.`);
      adb('input', 'keyevent', 'KEYCODE_SHIFT_LEFT'); await run(`document.getElementById('atlas-notify').click();`); await until('the switch', done, 10_000);
    };
    try {
      if (Number(adb('getprop', 'ro.build.version.sdk')) >= 33) adb('pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS');
      await until('the owner', () => run(`return document.querySelector('.mg-lamp')?.textContent === 'Atlas is running'`));
      await menu('Off'); await app.picture('notify-1-menu');
      await press(watches);
      await until('the notification of the line', has('1: Watching'));
      assert.match(service(), /isForeground=true/);
      await app.leave(); await sleep(4000);
      await ask('question');
      await until('the question as a notification', has('Atlas needs your answer | Run a command in a workspace'), 45_000);
      adb('cmd', 'statusbar', 'expand-notifications'); await sleep(1500); await app.picture('notify-2-question'); adb('cmd', 'statusbar', 'collapse');
      await app.back();
      await until('the question on the page', () => run(`return document.querySelector('.mg-ask .mg-what')?.textContent === 'npm test'`));
      await until('its notification to go, because the page shows it', hasNot('Atlas needs your answer'));
      await app.leave();
      await until('it to come back, because nobody answered', has('Atlas needs your answer'), 45_000);
      assert.equal(await ask('no'), '1');
      await until('it to go, because it was answered on the PC', hasNot('Atlas needs your answer'), 45_000);
      await ask('finished');
      await until('a word about finished work', has('Finished: Herbs for a balcony'), 45_000);
      await app.back(); await until('no question on the page', () => run(`return !document.querySelector('.mg-ask')`));
      await menu('On'); await press(() => !watches());
      await until('nothing of it to be left', () => !shown().length);
      await menu('Off'); await run(`window.atlasBack();`);
      assert.equal(app.crashes().length, 0, 'something of the app broke down');
      step('Notifications: a question shows on the phone while the app is behind, goes when it is answered on the PC, and all of it ends when it is switched off');
    } catch (e) {
      console.log('Notifications of the app:', shown().join(' || ') || 'none', '\nIts service:', service().split('\n').slice(0, 25).join('\n'));
      console.log(adb('logcat -d -v time Atlas:V AndroidRuntime:E ActivityManager:W "*:S" | tail -40'));
      throw e;
    }
  });

  // The microphone: the app records by itself and hands the sound to the page. An emulator gives silence, which is enough to see that it arrives.
  if (app.adb) await part('microphone', async () => {
    const adb = (...a) => app.adb('shell', ...a), seen = () => run(`return window.trialHeard;`);
    adb('pm', 'grant', APP, 'android.permission.RECORD_AUDIO');
    await run(`window.trialHeard = []; window.trialWants = true; window.atlasHeard = (what, more) => { window.trialHeard.push([what, more.length, more.slice(0, 8)]); return window.trialWants; };`);
    assert.equal(await run(`return window.atlasMic;`), 'app');
    // Without a touch nothing begins. The last one was longer ago than the three seconds that count.
    await sleep(4000); await run(`location.href = 'atlas-mic:on';`); await until('a no', async () => (await seen()).some(x => x[0] === 'no'));
    assert.ok(!(await seen()).some(x => x[0] === 'sound'), 'it must not listen without a touch');
    // A key counts as a touch. The app then asks whether this PC may be spoken to, because the yes of Android counts for the whole app.
    await run(`window.trialHeard = [];`); adb('input', 'keyevent', 'KEYCODE_SHIFT_LEFT'); await run(`location.href = 'atlas-mic:on';`);
    const box = await until('the question of the app', () => { const all = app.adb('exec-out', 'uiautomator', 'dump', '/dev/tty'); return /text="Allow"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/i.exec(all); }, 60_000);
    await app.picture('mic-1-question');
    assert.deepEqual(await seen(), [], 'it must not listen before the yes');
    const [x1, y1, x2, y2] = box.slice(1).map(Number); adb('input', 'tap', String(Math.round((x1 + x2) / 2)), String(Math.round((y1 + y2) / 2)));
    await until('an answer of the microphone', async () => (await seen()).length > 0);
    if ((await seen())[0][0] === 'no') { console.log('This emulator has no microphone, so the sound was not looked at.'); return; }
    await until('half a second of sound', async () => (await seen()).filter(x => x[0] === 'sound' && x[1] > 1000).length >= 5);
    await app.picture('mic-2-on');
    await run(`location.href = 'atlas-mic:off';`); await sleep(1500); const n = (await seen()).length; await sleep(1500); assert.equal((await seen()).length, n, 'it must be over at once');
    // A page that does not want the sound any more gets none, and whoever leaves the app is not listened to.
    await run(`window.trialHeard = []; window.trialWants = false;`); adb('input', 'keyevent', 'KEYCODE_SHIFT_LEFT'); await run(`location.href = 'atlas-mic:on';`); await until('the first word', async () => (await seen()).length > 0); await sleep(2000);
    assert.ok((await seen()).length <= 4, 'it must stop when nobody takes the sound');
    await run(`window.trialHeard = []; window.trialWants = true;`); adb('input', 'keyevent', 'KEYCODE_SHIFT_LEFT'); await run(`location.href = 'atlas-mic:on';`); await until('sound again', async () => (await seen()).some(x => x[0] === 'sound'));
    await app.leave(); await sleep(2000); await app.back(); const late = (await seen()).length; await sleep(1500); assert.equal((await seen()).length, late, 'it must end when the app is left');
    await run(`delete window.atlasHeard;`);
    step('The microphone begins only after a touch and a yes for this PC, its sound reaches the page, and it ends with the page and the app');
  });

  // Another certificate at the same address: the app says so, and the web view itself refuses it too.
  await part('changed', async () => {
  await ask('home');
  const reached = JSON.parse(await ask('asked')).length;
  await run(`setTimeout(() => location.reload(), 300);`); await sleep(4000);
  // Some web views then leave the old page standing. What counts is that nothing goes to the PC, and nothing comes from it.
  assert.deepEqual(JSON.parse(await ask('asked')).slice(reached), [], 'the web view must refuse another certificate');
  assert.doesNotMatch(String(await run(`return fetch('${home}api/hello').then(() => 'answered', () => 'refused')`).catch(() => 'no page')), /answered/);
  await app.again();
  assert.match(await until('a word about the other certificate', needsCode, 60_000), /certificate is another one/);
  await app.picture('11-changed');
  await enter(await ask('phone'));
  await until('the PC with its new certificate', () => run(`return location.href === ${JSON.stringify(home)} && !document.getElementById('join').hidden || document.querySelector('.mg-lamp')?.textContent === 'Atlas is running'`));
  step('Another certificate at that address is refused, until a new code proves it');
  });
  // On Android 13 the app was gone shortly after a start, now and then. Once more is luck, so it is started many times.
  if (app.adb) {
    let gone = 0;
    for (let i = 0; i < 10; i++) {
      await app.again(); const now = app.pids(); await sleep(6000);
      if (app.pids() !== now) { gone++; console.log(`Start ${i + 1}: the app was running as ${now}, and is now ${app.pids() || 'gone'}`); app.ended(); }
    }
    // The app holds a line to the fonts of Google Play services. When those stop, Android may close the app with them
    // ("DEPENDENCY DIED"). Leaving out androidx.emoji2 did not change that, so it is probably the web view of Android.
    console.log('What the app holds on to:', app.adb('shell', `dumpsys activity providers | grep -E '^ *[0-9]*:?.*->.*${APP}|${APP}.*(gms|google)|FontsProvider' | sort -u | head -20; true`).trim() || 'nothing was listed');
    console.log(`Started 10 times more. The app was gone soon after in ${gone}.`);
  }
  if (app.adb && (failed || app.crashes().length)) app.ended();
  if (failed) throw new Error(`${failed} of the parts failed`);
  // Opened again it goes on, so nothing else here would show that it broke down.
  if (app.adb) assert.equal(app.crashes().length, 0, 'the app broke down on the way');
  console.log('Everything worked.');
} catch (e) {
  if (e !== DONE && outside()) { app?.ended(); console.log(e.message); process.exitCode = ANEW; }
  else if (e !== DONE) {
    await app?.picture('failed').catch(() => {});
    console.log('On the page:', await app?.run(`return location.href + ' ' + (document.getElementById('atlas-said')?.textContent ?? '')`).catch(x => x.message));
    if (app?.adb) console.log(app.adb('shell', 'ls -l /sdcard/Download; logcat -d -v brief Atlas:V AndroidRuntime:E chromium:W "*:S" | tail -40'));
    throw e;
  }
} finally {
  await app?.end(); pc.kill();
}
