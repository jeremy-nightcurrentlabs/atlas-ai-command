// Before publishing: checks that nothing in the files git tracks names another product this
// project is not about, or carries a private detail of the PC it was built on.
//   npm run check-public
// The words looked for are in a file that is itself never published: private/not-public-words.txt
// (one per line). Without that file a small built-in pattern for personal paths is used.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let words: string[] = [];
try { words = fs.readFileSync(path.join(root, 'private', 'not-public-words.txt'), 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')); } catch { /* none */ }
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = new RegExp([...words.map(esc), 'C:\\\\Users\\\\(?!you\\b|name\\b)[\\w.-]+', '(?<!/api)/home/(?!you\\b|name\\b|clear/undo\\b)[\\w.-]+/'].join('|'), 'i');
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString().split('\0').filter(Boolean);
let bad = 0;
for (const f of files) {
  if (pattern.test(f)) { console.log(`${f}: the file name itself`); bad++; continue; }
  const full = path.join(root, f);
  let buf: Buffer; try { buf = fs.readFileSync(full); } catch { continue; }
  const text = buf.toString(buf.subarray(0, 4000).includes(0) ? 'latin1' : 'utf8');   // pictures and fonts are searched too
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) { const m = pattern.exec(lines[i]); if (m) { console.log(`${f}:${i + 1}: ${m[0]}`); bad++; if (bad > 400) break; } }
}
console.log(bad ? `\n${bad} place(s) to fix before publishing.` : `Clean: ${files.length} files checked against ${words.length} words.`);
process.exit(bad ? 1 : 0);
