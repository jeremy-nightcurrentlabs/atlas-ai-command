// A model takes no file away that was there before the request, also where it works freely, unless the person says yes or asked for it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { finished, makeRig, textCfg, tmpDir } from './helpers.ts';
import { askedToDelete, takesAway } from '../src/core/deletes.ts';

test('only a plain wish to delete just this file counts as one', () => {
  for (const s of ['delete old.html', 'Please remove the file "old.html" and tidy the rest', 'get rid of a.css, b.css and old.html', 'erase css/old.html.', 'delete the old.html file']) assert.equal(askedToDelete(s, 'css/old.html'), true, s);
  assert.equal(askedToDelete('delete the folder drafts', 'drafts'), true);
  for (const s of ['clean this site up', 'remove the menu from old.html', "remove old.html's header", "don't delete old.html", 'please do not ever delete old.html', 'delete very-old.html', 'delete old.html.bak', 'delete unused code', 'delete everything', 'make old.html better', '']) assert.equal(askedToDelete(s, 'css/old.html'), false, s);
});

test('commands that take files away are known, and ordinary ones are left alone', () => {
  const fine = (f: string) => f === 'mine.js';
  for (const c of ['rm index.html', 'rm -rf .', 'del index.html', 'del /q index.html', 'Remove-Item -Path .\\index.html -Force', 'npm test; rm index.html', 'npm test && rmdir /s /q src', 'rm *.html', 'Get-ChildItem *.html | Remove-Item', 'cmd /c del index.html', 'bash -c "rm index.html"', 'sudo rm index.html', 'rm mine.js index.html', 'Remove-Item mine.js,index.html', 'find . -name "*.html" -delete', 'find . -exec rm {} +', 'ls | xargs rm',
    'git clean -fd', 'git reset --hard', 'git checkout -- index.html', 'git checkout .', 'git restore index.html', 'git rm index.html', 'node -e "require(\'fs\').unlinkSync(\'index.html\')"', 'python -c "import os; os.remove(\'index.html\')"', '[System.IO.File]::Delete("index.html")', 'rm -rf dist/../src', 'rm "my page.html"']) assert.equal(takesAway(c, fine), true, c);
  // A name means another file after a change of folder, and rm has other ways to be written.
  for (const c of ['cd src && rm mine.js', 'cd src; del mine.js', 'Set-Location src; Remove-Item mine.js', '(cd src && rm mine.js)', 'bash -c "cd src && rm mine.js"', '/bin/rm index.html', '\\rm index.html', 'env rm index.html', 'time rm index.html', 'A=1 rm index.html', '(rm index.html)']) assert.equal(takesAway(c, fine), true, c);
  for (const c of ['cd src && npm test', 'cd src && rm -rf node_modules', '(rm mine.js)', 'cd src']) assert.equal(takesAway(c, fine), false, c);
  for (const c of ['npm test', 'npm run build', 'rm mine.js', 'rm -rf node_modules', 'rm -rf ./dist', 'Remove-Item -Recurse -Force build', 'rm debug.log', 'rm mine.js 2>/dev/null', 'git status', 'git checkout main', 'git clean -n', 'git rm --cached a.txt', 'git restore --staged a.txt', 'node server.js', 'node --test', 'echo rm index.html', 'grep -rn "rm " src', 'docker run --rm x', 'npm rm lodash', 'python app.py']) assert.equal(takesAway(c, fine), false, c);
});

test('working freely: a file from before the request goes only with a yes, and what the answer made goes by itself', async () => {
  const rig = await makeRig({ delay: 5 }), { core } = rig, dir = tmpDir('deletes');
  try {
    const w = core.workspaces.add(dir, true, 'Site'); core.workspaces.update(w.id, { free: true }); core.parts.terminal.allow(w.id); core.tools.unregister('use_helpers');
    const page = path.join(dir, 'index.html'), put = () => { fs.writeFileSync(page, '<h1>Tap</h1>\n'); fs.mkdirSync(path.join(dir, 'img'), { recursive: true }); fs.writeFileSync(path.join(dir, 'img', 'a.txt'), 'a'); };
    const asked: string[] = []; let yes = false; core.tools.on('ask', (id: string) => { asked.push(core.tools.approvals().find((p: any) => p.id === id)?.summary ?? ''); setImmediate(() => core.tools.answer(id, yes)); });
    const id = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id; let steps: any[] = [], n = 0;
    (core.brains.get(id) as any).chat = async (_: any, ctx: any) => { const s = steps.length > 1 ? steps.shift() : steps[0]; if (typeof s === 'string') ctx.onDelta(s); else ctx.onToolCalls([{ id: `d${++n}`, name: s[0], args: s[1] }]); };
    const run = async (content: string, ...s: any[]) => { put(); asked.length = 0; steps = [...s, 'Done.']; const j: any = await finished(core, core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content }], tools: true, workspaceId: w.id, space: 'workspace' }).id, 40_000); return core.answers.changes(j.id, w.id); };
    const del = (p: string) => ['delete_file', { path: p }], cmd = (command: string) => ['run_command', { command }], there = () => fs.existsSync(page);
    await run('clean this site up', del('index.html')); assert.equal(there(), true); assert.equal(asked.length, 1); assert.match(asked[0], /^Delete the file "index\.html" from "Site"\. A copy is kept/);
    await run('clean this site up', del('img')); assert.equal(asked.length, 1); assert.ok(fs.existsSync(path.join(dir, 'img', 'a.txt')));
    await run('clean this site up', cmd('rm index.html')); assert.equal(there(), true); assert.equal(asked.length, 1, 'a command is no way around it');
    // Whether commands run freely here depends on the PC, so the rule itself is looked at too, with a door that always says yes.
    const door = core.parts.terminal.door, was = door.free, free = (command: string) => (core.tools.get('run_command') as any).free({ command }, { userId: 'owner', isOwner: true, space: 'workspace', workspaceId: w.id, jobId: 'x' });
    door.free = () => true; assert.deepEqual(['echo hi', 'rm index.html', 'rm img/a.txt', 'rm nothing-there.txt', 'git clean -fd', 'rm ../index.html'].map(free), [true, false, false, true, false, false]); door.free = was;
    yes = true; assert.deepEqual(await run('clean this site up', del('index.html')), [{ path: 'index.html', change: 'deleted' }]); assert.equal(there(), false); assert.equal(asked.length, 1);
    await run('delete index.html', del('index.html')); assert.equal(there(), false); assert.equal(asked.length, 0, 'the person asked for just that');
    await run('clean this site up', ['write_file', { path: 'try.js', content: 'let a = 1;\n' }], del('try.js')); assert.equal(asked.length, 0); assert.ok(!fs.existsSync(path.join(dir, 'try.js'))); assert.equal(there(), true);
    await run('clean this site up', ['write_file', { path: 'index.html', content: '<h1>New</h1>\n' }], del('index.html')); assert.equal(asked.length, 1, 'written anew by the answer, but it was there before');
  } finally { await rig.close(); }
});
