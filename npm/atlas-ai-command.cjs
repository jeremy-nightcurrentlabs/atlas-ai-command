#!/usr/bin/env node
'use strict';
// What "npx atlas-ai-command" runs: starts the core of Atlas and opens the ordinary browser on it.
// The top of this file must be readable by old versions of Node.js, so that they can say what is missing.
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..'),
  CORE = path.join(ROOT, 'src', 'core');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const PORT = 4777; // the same as atlas-server
const HELP = `Atlas AI Command ${VERSION}: run AI models on your own computer.

  npx atlas-ai-command [options]

  --port N         the port on this computer (default ${PORT}, or a free one when that is taken)
  --data-dir DIR   where Atlas keeps its models, chats and settings
  --no-open        do not open the browser; say how to reach Atlas, also from another computer
  --version        say which version this is
  --help           show this text

Press Ctrl+C to stop Atlas.`;

const say = (text) => console.log('  ' + text);
// Written at once: on Windows, text that still waits is lost when a program ends itself.
const tell = (to, text) => {
  try {
    fs.writeSync(to, text + '\n');
  } catch (e) {
    /* nobody listens */
  }
};
function stop(text, code) {
  tell(2, text);
  process.exit(code || 1);
}

function read(args) {
  const o = { open: true, port: process.env.ATLAS_PORT || '', data: process.env.ATLAS_DATA_DIR || '' };
  for (let i = 0; i < args.length; i++) {
    const eq = args[i].indexOf('='),
      name = args[i].startsWith('--') && eq > 0 ? args[i].slice(0, eq) : args[i];
    const value = () => {
      const v = eq > 0 ? args[i].slice(eq + 1) : args[++i];
      if (!v || (eq < 0 && v.startsWith('--'))) stop(`${name} needs a value. Type "atlas-ai-command --help" for how to use it.`, 2);
      return v;
    };
    if (name === '--port') o.port = value();
    else if (name === '--data-dir') o.data = value();
    else if (args[i] === '--no-open') o.open = false;
    else if (args[i] === '--version' || args[i] === '-v') {
      tell(1, VERSION);
      process.exit(0);
    } else if (args[i] === '--help' || args[i] === '-h') {
      tell(1, HELP);
      process.exit(0);
    } else stop(`Atlas does not know "${args[i]}". Type "atlas-ai-command --help" for what it knows.`, 2);
  }
  if (o.port && !(/^\d{1,5}$/.test(o.port) && Number(o.port) > 0 && Number(o.port) < 65536))
    stop('The port is a whole number from 1 to 65535.', 2);
  return o;
}

const isFree = (port) =>
  new Promise((done) => {
    const s = net.createServer();
    s.once('error', () => done(false));
    s.listen(port, '127.0.0.1', () => s.close(() => done(true)));
  });

/** The browser of this computer. Answers whether it could be asked at all. */
function openBrowser(url) {
  const win = process.platform === 'win32',
    mac = process.platform === 'darwin';
  const cmd = win
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe')
    : mac
      ? '/usr/bin/open'
      : process.env.WSL_DISTRO_NAME
        ? 'wslview'
        : 'xdg-open';
  return new Promise((done) => {
    const p = spawn(cmd, win ? ['url.dll,FileProtocolHandler', url] : [url], { stdio: 'ignore', detached: !win, windowsHide: true });
    p.on('error', () => done(false));
    p.on('exit', (code) => done(code === 0));
    setTimeout(() => done(true), 4000).unref(); // some browsers keep it waiting for as long as they are open
    p.unref();
  });
}

/** A question to Atlas on this computer. Straight to it: with an agent of its own, a proxy named in the settings never sees the key. */
const call = (at, page, method, key) =>
  new Promise((yes, no) => {
    const q = http.request(
      at.url + page,
      {
        method,
        agent: new http.Agent(),
        timeout: 5000,
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + at.token } : {}) },
      },
      (r) => {
        let t = '';
        r.setEncoding('utf8');
        r.on('data', (d) => {
          t += d;
        });
        r.on('error', no);
        r.on('end', () => {
          try {
            if (r.statusCode !== 200) throw new Error(`it answered ${r.statusCode}`);
            yes(JSON.parse(t));
          } catch (e) {
            no(e);
          }
        });
      },
    );
    q.on('timeout', () => q.destroy(new Error('it did not answer')));
    q.on('error', no);
    q.end(method === 'POST' ? '{}' : undefined);
  });
/** Whatever answers there must prove that it knows the sign-in key before the key is sent to it. */
async function knowsKey(at) {
  try {
    const nonce = crypto.randomBytes(24).toString('base64url');
    return (await call(at, `/api/hello?nonce=${nonce}`, 'GET')).proof === crypto.createHmac('sha256', at.token).update(nonce).digest('hex');
  } catch (e) {
    return false;
  }
}

async function show(at, open) {
  if (open) {
    // The browser gets a code that works once, for a minute. The key itself is not shown.
    let done = false;
    try {
      const code = (await call(at, '/api/safety/browser-code', 'POST', true)).code;
      done = await openBrowser(`${at.url}/?code=${code}`);
    } catch (e) {
      /* said below */
    }
    say(done ? `Atlas is open in your browser, at ${at.url}` : `The browser could not be opened. Open this address yourself: ${at.url}`);
    say(`If it asks for a key: it is in the file ${at.tokenFile}`);
  } else {
    const { greeting } = await import(pathToFileURL(path.join(CORE, 'greeting.js')).href);
    say('On this computer, just open the address under 2 in a browser.');
    console.log(
      greeting(at.url, at.token, at.tokenFile, os.userInfo().username, os.hostname(), !!process.stdout.isTTY)
        .replace('  Press Ctrl+C here to stop Atlas.\n', '')
        .trimEnd(),
    );
  }
}

async function main() {
  const o = read(process.argv.slice(2));
  if (Number(process.versions.node.split('.')[0]) < 24)
    stop(
      `Atlas needs Node.js 24 or newer, and this computer has ${process.versions.node}: get the newest one from https://nodejs.org and try again.`,
    );
  if (process.getuid && process.getuid() === 0 && process.env.SUDO_USER) stop('Please start Atlas as your ordinary user, without sudo.');
  const { defaultDataDir } = await import(pathToFileURL(path.join(CORE, 'paths.js')).href);
  if (o.data) process.env.ATLAS_DATA_DIR = path.resolve(o.data);
  const data = defaultDataDir();
  try {
    fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  } catch (e) {
    stop(`Atlas could not make its data folder ${data}: ${e.message}`);
  }
  const open =
    o.open && (process.platform !== 'linux' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.env.WSL_DISTRO_NAME));

  const there = await running(data);
  if (there) return showOther(there, open);
  if (o.port && !(await isFree(Number(o.port)))) stop(`Port ${o.port} is used by another program. Choose another one with --port.`);
  const port = o.port || ((await isFree(PORT)) ? String(PORT) : '0');

  // What npm tells the programs it starts is not meant for the commands that people run inside Atlas.
  const env = {};
  for (const k of Object.keys(process.env))
    if (!/^(npm_(lifecycle|package|command|execpath|node_execpath|config_(local|global)_prefix|config_prefix)|INIT_CWD$)/.test(k))
      env[k] = process.env[k];
  for (const k of ['ATLAS_DESKTOP', 'ATLAS_APP_COMMAND', 'ATLAS_GREETING', 'ATLAS_STOP_ON_STDIN']) delete env[k];
  Object.assign(env, { ATLAS_DATA_DIR: data, ATLAS_PORT: port, NODE_NO_WARNINGS: '1' });

  say(`Starting Atlas AI Command ${VERSION} ...`);
  // In a group of its own, so that Ctrl+C reaches this program alone, which then lets the core finish properly.
  const core = spawn(process.execPath, [path.join(CORE, 'main.js')], {
    cwd: data,
    env,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  });
  let ready = false,
    already = false,
    stopping = 0,
    rest = '';
  const end = () => {
    if (++stopping === 1) {
      say('Stopping Atlas. Running work keeps its place.');
      if (core.connected) core.send('stop', () => {});
    } else if (stopping > 2) core.kill('SIGKILL'); // asked again and again
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, end);

  core.stdout.on('data', (d) => {
    rest += d;
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const l of lines) {
      const at = /^ATLAS_READY (\{.*\})/.exec(l);
      if (at) {
        ready = true;
        const j = JSON.parse(at[1]);
        show({ url: j.url, tokenFile: j.tokenFile, token: fs.readFileSync(j.tokenFile, 'utf8').trim() }, open).then(
          () => say('Leave this window open. Press Ctrl+C here to stop Atlas.'),
          (e) => say(`Atlas is running, at ${j.url} (${e.message})`),
        );
      } else if (l.startsWith('ATLAS_ALREADY_RUNNING')) already = true;
      else {
        // The engines are not in the package. The log says when one is fetched, and so does this window.
        const e = /^\S+ \[engines\] (.*)$/.exec(l),
          got = e && /^downloading (\S+)/.exec(e[1]);
        if (got) say(`Downloading an engine, the part that runs the models: ${got[1]}. This is done once and can take some minutes.`);
        else if (e && e[1].startsWith('unpacking ')) say('The download is complete and has the right fingerprint. Unpacking it.');
      }
    }
  });
  core.on('error', (e) => stop(`Atlas could not be started: ${e.message}`));
  core.on('close', async (code) => {
    if (stopping) process.exit(0);
    if (already) {
      // started twice at the same moment: the other one was first
      for (let i = 0; i < 20; i++) {
        const at = await running(data);
        if (at) return showOther(at, open);
        await new Promise((r) => setTimeout(r, 500));
      }
      stop(`Atlas is running already with the data in ${data}, but it does not answer. Close it and try again.`);
    }
    if (ready) console.error(`Atlas stopped unexpectedly. What happened is in ${path.join(data, 'logs', 'core.log')}`);
    process.exit(code || 1);
  });
}

/** The Atlas that runs already with this data, as an app or in another terminal. */
async function running(data) {
  try {
    const url = JSON.parse(fs.readFileSync(path.join(data, 'runtime.json'), 'utf8')).url,
      tokenFile = path.join(data, 'token');
    const at = { url, tokenFile, token: fs.readFileSync(tokenFile, 'utf8').trim() };
    return /^http:\/\/127\.0\.0\.1:\d+$/.test(url) && at.token.length >= 32 && (await knowsKey(at)) ? at : null;
  } catch (e) {
    return null;
  }
}
async function showOther(at, open) {
  say('Atlas is running on this computer already, so that one is shown.');
  await show(at, open);
  process.exit(0);
}

main().catch((e) => stop(`Atlas could not be started: ${e.message}`));
