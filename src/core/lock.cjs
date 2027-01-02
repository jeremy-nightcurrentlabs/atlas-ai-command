// What the core may open, for Node itself to hold it to (--permission). Plain JavaScript, because the window starts the core with it too.
//
// In the list are Atlas's own folders, and places of the system that hold programs and no files of the owner. The owner's folders are not in
// it: each one has a helper of its own while it is given (rooms/fs.ts). ATLAS_NO_LOCK=1 starts the core without the lock, to find a fault.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const real = p => { try { return fs.realpathSync.native(p); } catch { return p; } };
/** Places to look, and places to change. env: as the core will get it. */
function places(o) {
  const env = o.env ?? process.env, home = os.homedir(), win = process.platform === 'win32', mac = process.platform === 'darwin', at = (...p) => path.join(home, ...p);
  const system = win
    ? [env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData]
    : mac ? ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/opt', '/private/etc', '/etc', '/dev']
      : ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/opt', '/etc', '/proc', '/sys', '/dev', '/run/current-system', '/run/opengl-driver', '/run/opengl-driver-32', '/run/systemd', '/.flatpak-info', '/snap', '/app', '/var/lib/snapd', '/var/lib/flatpak', '/nix', '/gnu'];
  const local = env.LOCALAPPDATA ?? at('AppData', 'Local');
  // Programs that stand in the user folder, and the models of an Ollama: looked at, never changed.
  const search = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '', holdsHome = p => { const r = path.relative(real(p), real(home)); return r === '' || !(r.startsWith('..') || path.isAbsolute(r)); };
  const mine = [...search.split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(d => path.isAbsolute(d) && !holdsHome(d)), env.OLLAMA_MODELS, at('.ollama', 'models'), at('.grok'), at('.local', 'bin'),
    ...(win ? [path.join(local, 'Programs'), path.join(local, 'Google', 'Chrome', 'Application'), path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application'), path.join(local, 'Chromium', 'Application'), path.join(local, 'Vivaldi', 'Application'), path.join(local, 'Microsoft', 'Edge', 'Application')] : [at('Applications')])];
  const temp = [...new Set([os.tmpdir(), real(os.tmpdir())])].map(t => path.join(t, 'atlas-'));
  // Where "start with the computer" is written down (startup.ts).
  const sign = win ? [] : mac ? [at('Library', 'LaunchAgents')] : [path.join(env.XDG_CONFIG_HOME ?? at('.config'), 'autostart')];
  const own = [o.data, ...sign, ...(env.APPIMAGE ? [env.APPIMAGE, `${env.APPIMAGE}.new`] : []), env.ATLAS_PICTURES_DIR ?? at('Pictures', 'Atlas')];
  const both = l => [...new Set(l.filter(p => typeof p === 'string' && path.isAbsolute(p)).flatMap(p => [p, real(p)]))];
  return { read: [...both([o.program, path.dirname(process.execPath), ...system, ...mine]).filter(p => fs.existsSync(p)), ...both(own)], write: both(own), starts: temp };
}
/** The words Node is started with. A path with a star is left out: to Node it would mean more than it says. */
function lockArgs(o) {
  const env = o.env ?? process.env; if (env.ATLAS_NO_LOCK === '1') return [];
  const { read, write, starts } = places(o), there = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } }, flag = (name, l) => l.filter(p => !p.includes('*')).flatMap(p => [`--allow-fs-${name}=${p}`, ...(there(p) ? [] : [`--allow-fs-${name}=${path.join(p, '*')}`])]), wide = name => starts.filter(p => !p.includes('*')).map(p => `--allow-fs-${name}=${p}*`);
  // Newer versions of Node hold the network too, and then it has to be asked for. Older ones do not know the word and would not start.
  const net = process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : [];
  return ['--permission', '--allow-child-process', '--allow-worker', '--allow-addons', ...net, ...flag('read', read), ...wide('read'), ...flag('write', write), ...wide('write')];
}
module.exports = { lockArgs, places };
