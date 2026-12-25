// Macs only: signs every program and library of the engines, then writes their new fingerprints into the copy of
// engines.lock.json inside the app. Signing changes a file, and Atlas compares its engines with that list.
// electron-builder signs the app around them afterwards and leaves the engines alone (signIgnore in config.cjs).
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MACH_O = new Set(['cffaedfe', 'cafebabe']);
const start = file => { const fd = fs.openSync(file, 'r'), b = Buffer.alloc(4); try { fs.readSync(fd, b, 0, 4, 0); } finally { fs.closeSync(fd); } return b.toString('hex'); };

async function signEngines(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources', 'app');
  const list = path.join(app, 'src', 'core', 'engines', 'engines.lock.json'), lock = JSON.parse(fs.readFileSync(list, 'utf8'));
  const identity = process.env.ATLAS_MAC_IDENTITY || '-', how = identity === '-' ? [] : ['--timestamp', '--options', 'runtime'];
  const arch = { 1: 'x64', 3: 'arm64' }[context.arch];
  for (const engine of fs.readdirSync(path.join(app, 'engines'))) {
    const dir = path.join(app, 'engines', engine), known = lock[`darwin-${arch}/${engine}`];
    if (!known) throw new Error(`${engine} for ${arch} has no fingerprints. On such a Mac: node tools/setup-engines.ts --lock`);
    let signed = 0;
    for (const [name, sum] of Object.entries(known)) {
      const file = path.join(dir, name), hash = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      if (hash() !== sum) throw new Error(`${engine}/${name} is not the file it should be`);
      if (!MACH_O.has(start(file))) continue;
      execFileSync('codesign', ['--force', '--sign', identity, ...how, file], { stdio: ['ignore', 'ignore', 'inherit'] });
      known[name] = hash(); signed++;
    }
    console.log(`  signed ${signed} files of ${engine}`);
  }
  fs.writeFileSync(list, JSON.stringify(lock, null, 1) + '\n');
}
module.exports = signEngines;
