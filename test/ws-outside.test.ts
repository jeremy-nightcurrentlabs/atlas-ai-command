// What the Workspace hands to other programs, and a few words it shows: the file window, the browser, addresses in the output of a command, and the head of a review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageCommand, showCommand } from '../src/core/outside.ts';
import { sumWords, withAddresses } from '../src/ui/ws-words.js';

test('the file window gets one whole path and never runs it, and only web pages go to the browser', () => {
  const win = showCommand('C:\\My work\\a,b.exe', false, 'win32');
  assert.match(win.program, /explorer\.exe$/); assert.deepEqual([win.args, win.verbatim], [['/select,"C:\\My work\\a,b.exe"'], true]);
  assert.deepEqual(showCommand('C:\\My work', true, 'win32').args, ['"C:\\My work"']);
  assert.deepEqual(showCommand('D:\\', true, 'win32').args, ['D:\\'], 'the last backslash would hide the quote');
  assert.deepEqual(showCommand('/w/Tool.app', true, 'darwin'), { program: 'open', args: ['-R', '/w/Tool.app'] }, 'a program on a Mac is a folder: it is only pointed out');
  assert.deepEqual(showCommand('/w/run.sh', false, 'linux'), { program: 'xdg-open', args: ['/w'] });
  assert.deepEqual(pageCommand('/w/index.html', 'linux'), { program: 'xdg-open', args: ['/w/index.html'] });
  assert.deepEqual(pageCommand('C:\\w\\index.htm', 'win32').args, ['"C:\\w\\index.htm"']);
  for (const bad of ['/w/run.sh', '/w/index.html.exe', '/w/html']) assert.throws(() => pageCommand(bad, 'linux'), undefined, bad);
});

test('addresses a command prints can be pressed, and every letter it printed stays', () => {
  const links = (t: string) => { const all = withAddresses(t); assert.equal(all.map(x => x.text).join(''), t); return all.filter(x => x.href).map(x => x.href); };
  assert.deepEqual(links('Server on http://localhost:3000, and (http://127.0.0.1:8080/a_(b)).'), ['http://localhost:3000/', 'http://127.0.0.1:8080/a_(b)']);
  assert.deepEqual(links('Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...'), ['http://localhost:8000/']);
  assert.deepEqual(links('http://[::]:8000/ and localhost:5173/app'), ['http://localhost:8000/', 'http://localhost:5173/app']);
  assert.deepEqual(links('http://localhost:3000@example.com/ file:///etc/passwd javascript:alert(1) mylocalhost:3000 at x.js:10:20'), []);
});

test('a review says "looked at" only of what the person kept or put back', () => {
  const f = (path: string, state: string) => ({ path, state });
  assert.equal(sumWords([f('a', 'edited'), f('b', 'edited')], new Set()), ' changed');
  assert.equal(sumWords([f('a', 'here'), f('b', 'edited')], new Set()), ' changed, 1 to look at');
  assert.equal(sumWords([f('a', 'here'), f('b', 'back')], new Set(['a'])), ' changed. You have looked at all of them.');
});
