// Uses the real app the way a person does, against a pretend Atlas PC: a wrong address, a PC that is closed, joining with
// a pasted message, asking, saving files, going back, and opening the app again.
//   node test/try-app.mjs linux <program> <folder for pictures> [address]     (needs WebKitWebDriver and a screen, such as xvfb-run)
//   node test/try-app.mjs android <folder for pictures> [address]             (a debug build, installed on a running emulator)
//   node test/try-app.mjs ios <folder for pictures> [address]                 (built with --features trial, installed on a running simulator)
//   node test/try-app.mjs line <program> <folder for pictures> [address]      (the way of the iPhone trial, on a computer; takes no pictures)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import net from 'node:net';
import readline from 'node:readline';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const [kind, ...rest] = process.argv.slice(2);
const program = kind === 'linux' || kind === 'line' ? path.resolve(rest.shift()) : '', pictures = path.resolve(rest.shift()), address = rest.shift();
const APP = 'com.atlasaicommand.mobile';
fs.mkdirSync(pictures, { recursive: true });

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
  const stop = () => { line.close(); adb('shell', 'am', 'force-stop', APP); };
  await start();
  return {
    adb,
    run: async js => {
      const id = ++n;
      line.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async () => { ${js} })().catch(e => 'failed: ' + (e && e.message || e))`, awaitPromise: true, returnByValue: true, userGesture: true } }));
      const j = await Promise.race([new Promise(r => waiting.set(id, r)), sleep(15_000, null, { ref: false }).then(() => { throw new Error('the page gave no answer'); })]);
      if (j.error || j.result.exceptionDetails) throw new Error(JSON.stringify(j.error ?? j.result.exceptionDetails));
      return j.result.result.value;
    },
    picture: async name => fs.writeFileSync(path.join(pictures, `${name}.png`), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 })),
    // The way a person does it: first the home screen, then the app is swiped away.
    again: async () => { adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); await sleep(2000); stop(); await sleep(1000); await start(); },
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
  const { run } = app;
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
  await app.picture('4-answer');
  step('Joined, asked, and got an answer with a file');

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
  console.log('Everything worked.');
} catch (e) {
  if (e !== DONE) {
    await app?.picture('failed').catch(() => {});
    console.log('On the page:', await app?.run(`return location.href + ' ' + (document.getElementById('atlas-said')?.textContent ?? '')`).catch(x => x.message));
    if (app?.adb) console.log(app.adb('shell', 'ls -l /sdcard/Download; logcat -d -v brief Atlas:V AndroidRuntime:E chromium:W "*:S" | tail -40'));
    throw e;
  }
} finally {
  await app?.end(); pc.kill();
}
