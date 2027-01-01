// The questions Atlas asks before it does something: in every language, with names, addresses and commands letter for letter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { commandSaid } from '../src/ui/command-said.js';
import { LANGS, translator } from '../src/ui/words.js';
import { load } from '../tools/words.ts';

type Said = { exact?: string; text?: string }[];
const CODES = LANGS.map(l => l.code).filter(c => c !== 'en');
const whole = (l: Said) => l.map(p => p.exact ?? p.text ?? ' ').join('');

test('a command stands by itself, letter for letter, and nothing of the question is lost', () => {
  const s = (tool: string, summary: string): Said => commandSaid(tool, summary);
  // Only the tool that opens a site has the sentence at its end: in a command of another tool those words belong to the command.
  const ran = 'echo 1   Then open http://x in a closed browser, and stop the command again.'; assert.deepEqual(s('run_command', `Run with reduced rights in "shop": ${ran}`), [{ text: 'Run with reduced rights in "shop":' }, {}, { exact: ran }]);
  assert.deepEqual(s('run_command', 'Run with FULL rights in "shop": npm test'), [{ text: 'Run with FULL rights in "shop":' }, {}, { exact: 'npm test' }]);
  assert.deepEqual(s('run_command', 'Will NOT run (reduced rights are not possible here) in "shop": npm test')[2], { exact: 'npm test' });
  assert.deepEqual(s('try_site', 'Will NOT run in "shop": npm start   Then open http://localhost:3000/ in a closed browser, and stop the command again.'),
    [{ text: 'Will NOT run in "shop":' }, {}, { exact: 'npm start' }, {}, { text: 'Then open http://localhost:3000/ in a closed browser, and stop the command again.' }]);
  assert.deepEqual(s('run_command', 'Run with reduced rights in "shop": a command of 900 letters. All of it is shown below.').at(-1), { text: 'A command of 900 letters. All of it is shown below.' });
  assert.deepEqual(s('run_command', 'Run with reduced rights in "shop": echo 1 ... (this command is too long to show in full, so it will be refused)').slice(2), [{ exact: 'echo 1 ...' }, {}, { text: 'This command is too long to show in full, so it will be refused.' }]);
  assert.deepEqual(s('t_mine', 'Run "tool.exe" with "a b" "-x" in the workspace w1'), [{ text: 'Run a program in the workspace w1:' }, {}, { exact: '"tool.exe" "a b" "-x"' }]);
  // What is not known is shown as it is.
  for (const odd of ['something else: rm -rf', 'Run with reduced rights in nothing']) assert.deepEqual(s('run_command', odd), [{ exact: odd }]);
  for (const c of ['a\nb', 'echo "Then open x in a closed browser, and stop the command again."', ' two  spaces ']) assert.equal(whole(s('run_command', `Run with FULL rights in "shop": ${c}`)), `Run with FULL rights in "shop": ${c}`);
});

test('the page for phones splits a command in the same way', () => {
  const from = (f: string, a: string, z: string) => { const t = fs.readFileSync(path.join(ROOT, f), 'utf8'), i = t.indexOf(a); return t.slice(i, t.indexOf(z, i)).replace('export function', 'function').trim(); };
  const end = '/** Short facts in a row';
  const own = from('src/ui/member/owner.js', 'const LEAD', end), desk = fs.readFileSync(path.join(ROOT, 'src/ui/command-said.js'), 'utf8');
  assert.equal(own, desk.slice(desk.indexOf('const LEAD')).replace('export function', 'function').trim());
});

test('every question is there in every language, and what stands in it stays as it is', () => {
  const Q: [string, ...string[]][] = [
    ['Write the file "notes/Files.md" in "Settings" (3 lines). This replaces the file that is there now. A copy of it is kept.', 'notes/Files.md', 'Settings'],
    ['Write the file "Pictures" in "Settings" (1 line). This creates a new file. The workspace "Settings" is set to look only, so this will be refused.', 'Pictures', 'Settings'],
    ['Change the file "a.js" in "Site": replace 2 lines of text with 1 line. A copy of the present version is kept.', 'a.js', 'Site'],
    ['Change the file "a.js" in "Site", everywhere in it: replace 2 lines of text with 1 line. A copy of the present version is kept.', 'a.js'],
    ['Make the folder "Pictures" in "Site".', 'Pictures'], ['Rename "Files" to "Settings" in "Site".', 'Files', 'Settings'],
    ['Delete the folder "Pictures" and everything in it from "Site". A copy is kept, so it can be put back.', 'Pictures'], ['Delete the file "Close" from "Site". A copy is kept, so it can be put back.', 'Close'],
    ['Save a version of everything changed in "Site", with the note: "Settings. Files and so on".', 'Settings. Files and so on'],
    ['Open https://example.com/a in the browser window. Your yes lets Atlas read and use example.com for the rest of this answer.', 'https://example.com/a'],
    ['Read the page at example.com that is open in the browser window. Your yes lets Atlas read and use example.com for the rest of this answer.', 'example.com'], ['Click the button "Delete" on example.com.', 'Delete'], ['Click the link "Files" on example.com.', 'Files'], ['Click "Open" on example.com.', 'Open'],
    ['Type "Yes. Close it" in "Search" on example.com, and press Enter.', 'Yes. Close it', 'Search'], ['Type "Settings" in "Search" on example.com.', 'Settings', 'Search'], ['Press the key "Enter" on example.com.', 'Enter'],
    ['Scroll the page on example.com.', 'example.com'], ['Go back one page on example.com.', 'example.com'], ['Close the tab on example.com.', 'example.com'], ['Use something that is not on the page at example.com.', 'example.com'],
    ['This may send, buy, change or agree to something in your name. Look at the browser window before you say yes.'],
    ['Use "send" of the connector "Files". What it sends is shown below.', 'send', 'Files'], ['Make a picture of "Settings"', 'Settings'], ['Read the web page https://example.com/a', 'https://example.com/a'], ['Hand over the file "Close" as a download', 'Close'],
    ['At home: turn on Kitchen lamp.', 'Kitchen lamp'], ['At home: set Kitchen lamp to 40%.', 'Kitchen lamp', '40'], ['At home: unlock Front door A.', 'Front door A'],
    ['Save a routine called "Settings". It is saved for you alone, and does nothing until you run it. All of its steps are shown here.', 'Settings'],
    ['Let the online model "Big One" check the work. Your request and files of the project "Site", such as its code and README, are sent to Example Inc over the internet. A yes counts for everything it is chosen for here, until this work is finished.', 'Big One', 'Site', 'Example Inc'],
    ['Tools are off for all of Atlas. Your yes turns them on. The tool "web_x" is off. Your yes turns it on.', 'web_x'], ['To open this website: "https://example.com/a". Your yes turns them on.', 'https://example.com/a'],
    ['Later answers will use this. Say yes only when it is true and you want it kept. A web page can try to have something remembered.'],
    ['Download Chromium 145.0.1 from Google (180 MB) and install it for browser tests in your workspaces.', '145.0.1', '180'],
    ...['Run with reduced rights in "Files":', 'Run with FULL rights in "Files":', 'Will NOT run in "Files":', 'Will NOT run (reduced rights are not possible here) in "Files":'].map(x => [x, 'Files'] as [string, string]),
    ['Then open http://localhost:3000/ in a closed browser, and stop the command again.', 'http://localhost:3000/'],
  ];
  const english = /\b(?:the file|so this will|this answer|a copy|your yes|everything|on example|browser window|the connector|turns? (?:on|them)|such as|rights|the command|at home)\b/i;
  // On the screens, and on the page for phones, which has a shorter list of words.
  for (const c of CODES) for (const phone of [false, true]) {
    const say = translator(load(c, phone), c);
    for (const [en, ...keep] of Q) { const t = say(en); assert.ok(t, `${c}: ${en}`); for (const k of keep) assert.ok(t.includes(k), `${c}: ${k} in ${t}`); assert.doesNotMatch(t.replaceAll(/"[^"]*"/g, ''), english, `${c}: ${t}`); }
  }
});
