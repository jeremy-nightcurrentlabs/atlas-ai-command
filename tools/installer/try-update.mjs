// Tries the update button for real, on a computer to throw away: the installed Atlas is made to believe that it is older
// than every release. It then has to find the newest one on GitHub, download it, install it and start again by itself.
//   node tools/installer/try-update.mjs <program> <new empty folder for its data>
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [exe, data] = process.argv.slice(2).map(a => path.resolve(a)), LINUX = process.platform === 'linux', OLD = '0.0.1-beta.1';
if (!process.env.CI && process.env.ATLAS_TEST_INSTALL !== '1') { console.error('This replaces the installed Atlas. Only for a computer to throw away: set ATLAS_TEST_INSTALL=1.'); process.exit(1); }
const app = path.join(path.dirname(exe), 'resources', 'app', 'src', 'core', 'app.ts'), wait = ms => new Promise(r => setTimeout(r, ms));
const text = fs.readFileSync(app, 'utf8').replace(/APP_VERSION = '[^']+'/, `APP_VERSION = '${OLD}'`);
if (LINUX) {
  execFileSync('sudo', ['tee', app], { input: text, stdio: ['pipe', 'ignore', 'inherit'] });
  // The system's list of packages must say the same, or the script rightly refuses an older one. And nobody is here to type a password.
  execFileSync('sudo', ['sed', '-i', `/^Package: atlas-ai-command$/,/^$/s/^Version: .*/Version: ${OLD.replace('-', '~')}/`, '/var/lib/dpkg/status']);
  const rule = `polkit.addRule(function(a, s) { if (a.id == "com.atlas-ai-command.update" && s.user == "${process.env.USER}") return polkit.Result.YES; });\n`;
  execFileSync('sudo', ['tee', '/etc/polkit-1/rules.d/49-atlas-trial.rules'], { input: rule, stdio: ['pipe', 'ignore', 'inherit'] });
  await wait(3000);
} else fs.writeFileSync(app, text);

const read = f => { try { return fs.readFileSync(path.join(data, f), 'utf8').trim(); } catch { return ''; } };
const call = async (p, post) => { const r = await fetch(JSON.parse(read('runtime.json')).url + p, { method: post ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + read('token'), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30_000) }); return r.json(); };
const until = async (what, seconds, fn) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(1000)) { const v = await fn().catch(e => { if (e.stop) throw e; }); if (v) return v; } throw new Error(`too slow: ${what}`); };
const step = async (what, seconds, done) => until(what, seconds, async () => { const v = await call('/api/updates'); if (v.problem) throw Object.assign(new Error(v.problem), { stop: true }); return !v.doing && done(v) && v; });

try {
  spawn(exe, [], { env: { ...process.env, ATLAS_DATA_DIR: data }, detached: true, stdio: 'ignore' }).unref();
  const first = await until('Atlas starts', 90, async () => (await call('/api/state')).app.version === OLD && JSON.parse(read('runtime.json')).pid);
  const v = await call('/api/updates/look', true);
  if (!v.found || !v.megabytes) throw new Error('No newer version was found: ' + JSON.stringify(v));
  console.log(`Installed as "${v.kind}". Found ${v.found}, ${v.megabytes} MB`);
  await call('/api/updates/download', true);
  await step('the download', 900, x => x.ready);
  console.log('Downloaded and checked');
  await call('/api/updates/install', true);
  // The old one goes away in the middle of this, so only the new one is asked.
  const now = await until('the new version starts by itself', 600, async () => {
    const pid = JSON.parse(read('runtime.json')).pid;
    if (pid === first) { const x = await call('/api/updates'); if (x.problem) throw Object.assign(new Error(`${x.problem} ${x.line ?? ''}`), { stop: true }); return false; }
    return (await call('/api/state')).app.version;
  });
  if (now !== v.found) throw new Error(`It says it is ${now}`);
  console.log(`PASSED: Atlas closed, installed ${now} and opened again`);
  try { if (LINUX) execFileSync('pkill', ['-f', '^/opt/Atlas AI Command/']); else execFileSync('taskkill', ['/F', '/T', '/IM', path.basename(exe)], { stdio: 'ignore' }); } catch { /* gone already */ }
} catch (e) { console.error('FAILED: ' + e.message); try { console.error(fs.readFileSync(path.join(data, 'logs', fs.readdirSync(path.join(data, 'logs')).at(-1)), 'utf8').slice(-3000)); } catch { /* no log */ } process.exit(1); }
process.exit(0);
