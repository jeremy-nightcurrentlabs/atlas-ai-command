// The apt repository: the small files by which "sudo apt upgrade" on Debian and Ubuntu finds new versions of Atlas.
//   APT_GPG_KEY="$(cat key.asc)" node tools/installer/apt-repo.ts <version> <folder with the .deb files> <new folder>
//
// The packages stay where they are: on the release of their version. Only the lists are here, and they become the files
// of one more release with the fixed tag "apt". That works because apt puts the two parts of a source line together:
//   https://github.com/<owner>/<repository>/releases/download/  +  apt/                    +  InRelease
//   https://github.com/<owner>/<repository>/releases/download/  +  v1.2.3/Atlas-1.2.3-amd64.deb   (Filename in Packages)
// Tried with a real apt; see docs/RELEASES-LINUX.md for how, and for what the owner sets up once.
//
// Two things other repositories have are left out on purpose:
//   Acquire-By-Hash  needs folders, and the files of a release cannot lie in folders.
//   Valid-Until      would make apt refuse everything when no new version comes out for a while.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { NUMBER } from '../../src/core/app.ts';

export const TAG = 'apt', KEY = 'atlas-ai-command';
const NAME = 'atlas-ai-command', ARCHS = ['amd64', 'arm64'];

/** The text about a package that lies in it (its "control" file). A .deb is an "ar" file with a small tar in it. */
export function control(file: string): string {
  const fd = fs.openSync(file, 'r');
  try {
    const part = (at: number, n: number) => { const b = Buffer.alloc(n); if (fs.readSync(fd, b, 0, n, at) !== n) throw new Error(`${path.basename(file)} is cut off`); return b; };
    if (part(0, 8).toString('latin1') !== '!<arch>\n') throw new Error(`${path.basename(file)} is not a package`);
    for (let at = 8; ;) {
      const head = part(at, 60).toString('latin1'), name = head.slice(0, 16).trim().replace(/\/$/, ''), size = Number(head.slice(48, 58));
      if (!Number.isSafeInteger(size) || size < 0) throw new Error(`${path.basename(file)} is not a package`);
      if (!name.startsWith('control.tar')) { at += 60 + size + size % 2; continue; }
      const raw = part(at + 60, size), open = { '.gz': zlib.gunzipSync, '.zst': zlib.zstdDecompressSync, '': (b: Buffer) => b }[name.slice(11)];
      if (!open) throw new Error(`${name} in ${path.basename(file)} is packed in a way this script cannot read`);
      const tar = open(raw);
      for (let i = 0; i + 512 <= tar.length && tar[i];) {
        const text = (from: number, n: number) => tar.toString('utf8', i + from, i + from + n).split('\0')[0], bytes = parseInt(text(124, 12), 8);
        if (/^(\.\/)?control$/.test(text(0, 100))) return tar.toString('utf8', i + 512, i + 512 + bytes).trim();
        i += 512 + Math.ceil(bytes / 512) * 512;
      }
      throw new Error(`${path.basename(file)} says nothing about itself`);
    }
  } finally { fs.closeSync(fd); }
}
const field = (text: string, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'mi').exec(text)?.[1].trim() ?? '';

async function sums(file: string) {
  const a = crypto.createHash('sha256'), b = crypto.createHash('sha512');
  for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20 })) { a.update(c); b.update(c); }
  return { SHA256: a.digest('hex'), SHA512: b.digest('hex') };
}

/** The list of packages, from the .deb files themselves. A processor without a file is not listed. */
export async function packages(version: string, dir: string): Promise<{ text: string; archs: string[] }> {
  if (!NUMBER.test(version)) throw new Error(`"${version}" is not a version`);
  const archs = ARCHS.filter(a => fs.existsSync(path.join(dir, `Atlas-${version}-${a}.deb`))), out: string[] = [];
  if (!archs.length) throw new Error(`There is no Atlas-${version}-amd64.deb or Atlas-${version}-arm64.deb in ${dir}`);
  for (const a of archs) {
    const name = `Atlas-${version}-${a}.deb`, file = path.join(dir, name), text = control(file);
    // A package writes 0.1.0-beta.2 as 0.1.0~beta.2, which apt sorts before 0.1.0.
    for (const [k, v] of [['Package', NAME], ['Version', version.replace('-', '~')], ['Architecture', a]]) if (field(text, k) !== v) throw new Error(`${name} says "${k}: ${field(text, k)}", and not ${v}`);
    if (/^\s*$/m.test(text)) throw new Error(`${name} has an empty line in what it says about itself`);
    out.push([text, `Filename: v${version}/${name}`, `Size: ${fs.statSync(file).size}`, ...Object.entries(await sums(file)).map(([k, v]) => `${k}: ${v}`)].join('\n') + '\n');
  }
  return { text: out.join('\n'), archs };
}

/** What gets signed: the size and fingerprint of each list. */
export function release(files: Record<string, Buffer>, archs: string[], when = new Date()): string {
  const hash = (how: string) => [`${how.toUpperCase()}:`, ...Object.entries(files).map(([n, b]) => ` ${crypto.createHash(how).update(b).digest('hex')} ${b.length} ${n}`)];
  return ['Origin: Atlas AI Command', 'Label: Atlas AI Command', `Suite: ${TAG}`, `Codename: ${TAG}`, `Date: ${when.toUTCString().replace('GMT', 'UTC')}`,
    `Architectures: ${archs.join(' ')}`, 'Description: Atlas AI Command for Debian and Ubuntu', ...hash('sha256'), ...hash('sha512')].join('\n') + '\n';
}

/** Signs in a folder of its own that is gone afterwards: the keys of whoever runs this are not looked at. */
export function sign(text: string, key: string, passphrase = ''): Record<string, Buffer> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-gpg-'));
  const env: NodeJS.ProcessEnv = { ...process.env, GNUPGHOME: home, LC_ALL: 'C' }; delete env.APT_GPG_KEY; delete env.APT_GPG_PASSPHRASE;
  const gpg = (args: string[], input: string | Buffer = '') => {
    const r = spawnSync('gpg', ['--batch', '--no-tty', '--quiet', ...args], { env, input, maxBuffer: 1 << 24 });
    if (r.status !== 0) throw new Error(`gpg could not do "${args.find(a => /^--(import|list|clear|detach|export|verify)/.test(a))}": ${(r.error?.message ?? r.stderr.toString()).trim().slice(-500)}`);
    return r.stdout;
  };
  try {
    gpg(['--import'], key.trim() + '\n');
    // More than one key signs with each of them: that is how a new key takes over from an old one.
    const lines = gpg(['--list-secret-keys', '--with-colons']).toString().split('\n').map(l => l.split(':')), ids: string[] = [];
    lines.forEach((l, i) => { if (l[0] === 'sec') ids.push(lines.slice(i).find(x => x[0] === 'fpr')![9]); });
    if (!ids.length) throw new Error('APT_GPG_KEY holds no private key. It begins with: -----BEGIN PGP PRIVATE KEY BLOCK-----');
    fs.writeFileSync(path.join(home, 'text'), text);
    const by = (how: string[]) => gpg(['--pinentry-mode', 'loopback', '--passphrase-fd', '0', '--digest-algo', 'SHA512', ...ids.flatMap(i => ['--local-user', i]), '--output', '-', ...how, path.join(home, 'text')], passphrase + '\n');
    const out = { InRelease: by(['--clear-sign']), 'Release.gpg': by(['--armor', '--detach-sign']), [`${KEY}.gpg`]: gpg(['--export', ...ids]), [`${KEY}.asc`]: gpg(['--armor', '--export', ...ids]) };
    fs.writeFileSync(path.join(home, 'signed'), out.InRelease);
    gpg(['--verify', path.join(home, 'signed')]);
    return out;
  } finally {
    spawnSync('gpgconf', ['--kill', 'all'], { env, stdio: 'ignore' });
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function make(version: string, dir: string, out: string, key: string, passphrase = '') {
  const { text, archs } = await packages(version, dir), lists = { Packages: Buffer.from(text), 'Packages.gz': zlib.gzipSync(text, { level: 9 }) }, rel = release(lists, archs);
  const files: Record<string, Buffer | string> = { ...lists, Release: rel, ...sign(rel, key, passphrase) };
  fs.mkdirSync(out, { recursive: true });
  for (const [n, b] of Object.entries(files)) fs.writeFileSync(path.join(out, n), b);
  return { archs, files: Object.keys(files) };
}

if (import.meta.main) {
  const [version, dir, out] = process.argv.slice(2), key = process.env.APT_GPG_KEY ?? '';
  if (!version || !dir || !out) { console.error('node tools/installer/apt-repo.ts <version> <folder with the .deb files> <new folder>'); process.exit(1); }
  if (!key.trim()) {
    console.log(`${process.env.GITHUB_ACTIONS ? '::notice::' : ''}The apt repository was not made: there is no key to sign it with (APT_GPG_KEY). docs/RELEASES-LINUX.md says how to make one.`);
    process.exit(0);
  }
  try { const r = await make(version, dir, out, key, process.env.APT_GPG_PASSPHRASE); console.log(`The apt repository for ${version} (${r.archs.join(' and ')}) is in ${out}: ${r.files.join(', ')}`); }
  catch (e) { console.error('FAILED: ' + (e as Error).message); process.exit(1); }
}
