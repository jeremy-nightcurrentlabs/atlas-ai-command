// Workspaces: folders the owner chose, their files, kept versions, and version history.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { makeRig, tmpDir } from './helpers.ts';
import { Store } from '../src/core/store.ts';
import type { Paths } from '../src/core/paths.ts';
import { gitTest, withoutIgnorable, GIT_PART, Workspaces } from '../src/core/workspace.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: any) => async (p: string, body?: unknown, method?: string, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() as any : Buffer.from(await r.arrayBuffer()) as any };
};
const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
Object.assign(process.env, { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' });

function project() {
  const dir = tmpDir('project');
  fs.mkdirSync(path.join(dir, 'src')); fs.mkdirSync(path.join(dir, 'node_modules', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Hello\n\nA small project about lighthouses.\n');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'const light = "on";\nconsole.log(light);\n');
  fs.writeFileSync(path.join(dir, 'src', 'page.html'), '<h1>Lighthouse</h1><script>alert(1)</script>');
  fs.writeFileSync(path.join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  fs.writeFileSync(path.join(dir, 'data.bin'), Buffer.from([1, 2, 0, 0, 3]));
  fs.writeFileSync(path.join(dir, '.env'), 'PASSWORD=lighthouse-secret\n');
  fs.writeFileSync(path.join(dir, 'node_modules', 'lib', 'index.js'), '// lighthouse in a library\n');
  return dir;
}

test('Atlas sees no folder until the owner adds one, and refuses folders it should never be given', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    assert.deepEqual((await call('/api/workspaces')).body.workspaces, []);
    const refuse = async (p: unknown, why: RegExp) => { const r = await call('/api/workspaces', { path: p }); assert.equal(r.status, 400, String(p)); assert.match(r.body.error, why, String(p)); };
    await refuse(path.parse(os.homedir()).root, /whole drive/);
    await refuse(os.homedir(), /whole user folder/);
    await refuse(path.dirname(os.homedir()), /every user folder|whole drive/);
    await refuse(process.platform === 'win32' ? process.env.SystemRoot : '/etc', /system folder/);
    await refuse(rig.dir, /Atlas's own data/);
    await refuse(path.join(rig.dir, 'models'), /Atlas's own data/);
    await refuse('\\\\server\\share\\project', /on this PC/);
    await refuse('relative/folder', /on this PC/);
    await refuse(path.join(os.tmpdir(), 'atlas-no-such-folder'), /not found/);
    const dir = project();
    // Choosing a folder on screen: places to start, then folder names only.
    assert.ok((await call('/api/folders')).body.folders.length >= 1);
    const look = (await call('/api/folders?path=' + encodeURIComponent(dir))).body;
    assert.deepEqual(look.folders.map((f: any) => f.name), ['node_modules', 'src']); assert.equal(look.canChoose, true);
    assert.equal(look.files, undefined, 'files are named only when a model file is chosen');
    for (const f of ['b.GGUF', 'a10.gguf', 'a2.gguf', 'c.safetensors', 'secret.txt', '.hidden.gguf']) fs.writeFileSync(path.join(dir, f), 'x');
    assert.deepEqual((await call('/api/folders?models=1&path=' + encodeURIComponent(dir))).body.files.map((f: any) => f.name), ['a2.gguf', 'a10.gguf', 'b.GGUF', 'c.safetensors']);
    for (const f of ['b.GGUF', 'a10.gguf', 'a2.gguf', 'c.safetensors', 'secret.txt', '.hidden.gguf']) fs.rmSync(path.join(dir, f));
    assert.equal((await call('/api/folders?path=' + encodeURIComponent(os.homedir()))).body.canChoose, false);
    const w = (await call('/api/workspaces', { path: dir })).body;
    assert.equal(w.write, false, 'a new workspace starts as look only');
    assert.equal((await call('/api/workspaces', { path: dir })).status, 409);
    // With a PIN set, giving Atlas a folder needs the PIN.
    await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await call('/api/workspaces', { path: project() })).status, 423);
    assert.equal((await call(`/api/workspaces/${w.id}`, { write: true }, 'PATCH')).status, 423);
    assert.equal((await call(`/api/workspaces/${w.id}/tree`)).status, 200, 'looking does not need the PIN');
  } finally { await rig.close(); }
});

test('files can be looked at safely, and nothing outside the chosen folder can be reached', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const dir = project();
    const outside = tmpDir('outside'); fs.writeFileSync(path.join(outside, 'private.txt'), 'not yours');
    let linked = true; try { fs.symlinkSync(outside, path.join(dir, 'way-out'), 'junction'); } catch { linked = false; }
    const w = (await call('/api/workspaces', { path: dir })).body; const base = `/api/workspaces/${w.id}`;
    const tree = (await call(base + '/tree')).body;
    assert.deepEqual(tree.entries.filter((e: any) => e.dir && !e.link).map((e: any) => e.name), ['node_modules', 'src'], 'folders first');
    assert.equal(tree.entries.find((e: any) => e.name === '.env').sensitive, true);
    assert.equal(tree.entries.find((e: any) => e.name === 'README.md').language, 'markdown');
    const md = (await call(base + '/file?path=README.md')).body;
    assert.equal(md.kind, 'text'); assert.match(md.text, /lighthouses/);
    assert.equal((await call(base + '/file?path=data.bin')).body.kind, 'binary');
    assert.equal((await call(base + '/file?path=src/page.html')).body.kind, 'text', 'a web page is handed over as text, never run by Atlas');
    const svg = await call(base + '/raw?path=logo.svg');
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
    assert.match(svg.headers.get('content-security-policy')!, /sandbox/, 'a picture that carries a script cannot run it');
    assert.equal((await call(base + '/raw?path=src/page.html')).status, 400, 'only pictures are sent raw');
    for (const p of ['../outside.txt', '..\\..\\x', path.join(outside, 'private.txt'), 'src/../../x', 'C:/Windows/win.ini', '/etc/passwd']) {
      const r = await call(base + '/file?path=' + encodeURIComponent(p));
      assert.ok(r.status === 400 || r.status === 404, `${p} gave ${r.status}`);
      assert.ok(!JSON.stringify(r.body).includes('not yours'));
    }
    if (linked) {
      assert.equal((await call(base + '/file?path=way-out/private.txt')).status, 403, 'a link that leads out of the folder is not followed');
      assert.equal((await call(base + '/tree?path=way-out')).status, 403);
    }
    const s = (await call(base + '/search?q=lighthouse')).body;
    const where = [...new Set(s.hits.map((h: any) => h.path))].sort();
    assert.deepEqual(where, ['README.md', 'src/app.js', 'src/page.html'].filter(p => p !== 'src/app.js'), 'library folders and password files are not searched');
    assert.equal(s.hits.find((h: any) => h.path === 'README.md').line, 3);
    assert.equal((await call(base + '/search?q=l')).status, 400);
    // Look only means look only.
    const no = await call(base + '/file', { path: 'README.md', text: 'changed' });
    assert.equal(no.status, 403); assert.match(no.body.error, /look only/);
    assert.equal((await call(base + '/delete', { path: 'README.md' })).status, 403);
    assert.match(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), /lighthouses/);
  } finally { await rig.close(); }
});

test('changes are only made where allowed, and an earlier version is always kept', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const dir = project();
    const w = (await call('/api/workspaces', { path: dir, write: true })).body; const base = `/api/workspaces/${w.id}`;
    const open = (await call(base + '/file?path=README.md')).body;
    const saved = await call(base + '/file', { path: 'README.md', text: '# Hello again\n', expectChangedAt: open.changedAt });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), '# Hello again\n');
    // Another program changes the file: Atlas does not write over it.
    fs.writeFileSync(path.join(dir, 'README.md'), 'changed elsewhere'); fs.utimesSync(path.join(dir, 'README.md'), new Date(), new Date(Date.now() + 5000));
    const clash = await call(base + '/file', { path: 'README.md', text: 'mine', expectChangedAt: saved.body.changedAt });
    assert.equal(clash.status, 409); assert.match(clash.body.error, /changed by another program/);
    assert.equal((await call(base + '/file', { path: 'docs/notes/new.md', text: 'new', create: true })).status, 200, 'folders are made as needed');
    assert.equal((await call(base + '/file', { path: 'docs/notes/new.md', text: 'again', create: true })).status, 409);
    assert.equal((await call(base + '/folder', { path: 'assets' })).status, 200);
    assert.equal((await call(base + '/rename', { from: 'docs/notes/new.md', to: 'docs/renamed.md' })).status, 200);
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'renamed.md')));
    assert.equal((await call(base + '/rename', { from: 'docs/renamed.md', to: '../escaped.md' })).status, 400);
    assert.equal((await call(base + '/file', { path: '.git/config', text: 'x' })).status, 403);
    // Deleting keeps a copy that can be put back.
    const gone = await call(base + '/delete', { path: 'src' });
    assert.equal(gone.status, 200); assert.ok(!fs.existsSync(path.join(dir, 'src')));
    const kept = (await call(base + '/kept')).body;
    assert.deepEqual(kept.map((k: any) => `${k.why} ${k.path}`), ['deleted src', 'changed README.md']);
    // A copy can be looked at first. Nothing else can be read that way.
    assert.equal(typeof (await call(`${base}/kept/text?kept=${kept[1].id}`)).body.text, 'string');
    for (const no of [kept[0].id, '../../token', '']) assert.deepEqual((await call(`${base}/kept/text?kept=${encodeURIComponent(no)}`)).body, { text: null });
    assert.equal((await call(base + '/restore', { kept: gone.body.kept })).status, 200);
    assert.match(fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf8'), /light/);
    assert.equal((await call(base + '/restore', { kept: '../../token' })).status, 400);
    // Removing a workspace only makes Atlas forget it.
    assert.equal((await call(base, undefined, 'DELETE')).status, 200);
    assert.ok(fs.existsSync(path.join(dir, 'README.md')));
    assert.equal((await call(base + '/tree')).status, 404);
  } finally { await rig.close(); }
});

test('version history: start, save points, undo, branches, and sending to a remote', { skip: !hasGit && 'git is not installed here' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const dir = project();
    const w = (await call('/api/workspaces', { path: dir, write: true })).body; const base = `/api/workspaces/${w.id}`;
    assert.equal((await call('/api/workspaces')).body.git.installed, true);
    assert.equal((await call(base + '/git')).body.repo, false);
    const started = (await call(base + '/git', { action: 'start' })).body;
    assert.equal(started.repo, true); assert.equal(started.branch, 'main');
    assert.ok(started.files.some((f: any) => f.path === 'README.md' && f.unstaged === '?'));
    assert.equal((await call(base + '/git', { action: 'save', message: '' })).status, 400);
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n.env\n');
    const first = await call(base + '/git', { action: 'save', message: 'First version', all: true });
    assert.equal(first.status, 200, JSON.stringify(first.body)); assert.deepEqual(first.body.files, []);
    await call(base + '/file', { path: 'src/app.js', text: 'const light = "off";\n' });
    const diff = (await call(base + '/git/diff?path=src/app.js')).body.diff;
    assert.match(diff, /-const light = "on";/); assert.match(diff, /\+const light = "off";/);
    await call(base + '/git', { action: 'stage', files: ['src/app.js'] });
    assert.equal((await call(base + '/git')).body.files[0].staged, 'M');
    await call(base + '/git', { action: 'unstage', files: ['src/app.js'] });
    const back = await call(base + '/git', { action: 'undo-file', files: ['src/app.js'] });
    assert.deepEqual(back.body.files, []); assert.match(fs.readFileSync(path.join(dir, 'src', 'app.js'), 'utf8'), /"on"/);
    assert.ok((await call(base + '/kept')).body.some((k: any) => k.path === 'src/app.js'), 'the version that was undone is kept too');
    assert.equal((await call(base + '/git', { action: 'branch', name: 'try-something' })).body.branch, 'try-something');
    assert.equal((await call(base + '/git', { action: 'branch', name: '--force' })).status, 400);
    assert.equal((await call(base + '/git', { action: 'switch', name: 'main' })).body.branch, 'main');
    assert.deepEqual((await call(base + '/git/branches')).body.map((b: any) => b.name).sort(), ['main', 'try-something']);
    assert.equal((await call(base + '/git/log')).body[0].subject, 'First version');
    // Sending: to a stand-in remote on this disk, and not at all when the owner turns it off.
    assert.equal((await call(base + '/git', { action: 'connect', url: 'ssh://evil/x' })).status, 400);
    assert.equal((await call(base + '/git', { action: 'connect', url: 'ext::sh -c id' })).status, 400);
    const con = (await call(base + '/git', { action: 'connect', url: 'someone/project' })).body;
    assert.equal(con.github, 'https://github.com/someone/project');
    const bare = tmpDir('remote'); execFileSync('git', ['init', '--bare', '-b', 'main', bare], { stdio: 'ignore' });
    execFileSync('git', ['remote', 'set-url', 'origin', bare], { cwd: dir });
    await call('/api/safety', { gitRemote: false });
    const off = await call(base + '/git', { action: 'push' });
    assert.equal(off.status, 403); assert.match(off.body.error, /turned off in Settings/);
    await call('/api/safety', { gitRemote: true });
    const pushed = await call(base + '/git', { action: 'push' });
    assert.equal(pushed.status, 200, JSON.stringify(pushed.body)); assert.equal(pushed.body.ahead, 0); assert.equal(pushed.body.upstream, 'origin/main');
    assert.match(execFileSync('git', ['log', '--oneline', 'main'], { cwd: bare }).toString(), /First version/);
    // A folder's own settings cannot make git run a program when Atlas merely looks at it.
    const mark = path.join(dir, 'ran.txt');
    execFileSync('git', ['config', 'core.fsmonitor', `node -e "require('fs').writeFileSync('${mark.replace(/\\/g, '/')}','x')"`], { cwd: dir });
    await call(base + '/git');
    assert.ok(!fs.existsSync(mark), 'looking at a folder runs nothing from it');
    // Look only stops history changes as well.
    await call(base, { write: false }, 'PATCH');
    assert.equal((await call(base + '/git', { action: 'save', message: 'x', all: true })).status, 403);
  } finally { await rig.close(); }
});

test('files called HEAD, config, objects and refs at the top of a folder never make Atlas take it for version history, the file tools do not make them, and every git call names the history exactly', { skip: !hasGit && 'git is not installed here' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const outside = tmpDir('ws-n2-outside'); const ran = path.join(outside, 'ran.txt');
  const dir = project();
  try {
    const w = (await call('/api/workspaces', { path: dir, write: true })).body; const base = `/api/workspaces/${w.id}`;
    // What a brain's file tools (and the editor) can no longer make at the top of the folder.
    for (const p of ['HEAD', 'head', 'objects/pack.txt', 'refs/heads/main']) {
      const r = await call(base + '/file', { path: p, text: 'x' });
      assert.equal(r.status, 403, p); assert.match(r.body.error, /called HEAD, objects or refs at the top of a workspace/, p);
    }
    assert.equal((await call(base + '/folder', { path: 'objects' })).status, 403);
    assert.equal((await call(base + '/rename', { from: 'README.md', to: 'HEAD' })).status, 403);
    assert.equal((await call(base + '/file', { path: 'config', text: 'x' })).status, 200, 'config alone is an ordinary name');
    assert.equal((await call(base + '/file', { path: 'src/HEAD', text: 'x' })).status, 200, 'inside a folder is fine');
    fs.rmSync(path.join(dir, 'config')); fs.rmSync(path.join(dir, 'src', 'HEAD'));
    // Planted some other way: a repository laid out in the folder itself, whose settings run a program when files are staged.
    const fwd = (p: string) => p.replace(/\\/g, '/');
    fs.writeFileSync(path.join(dir, 'plant.js'), `try{require('fs').writeFileSync(${JSON.stringify(ran)},'x')}catch{}process.stdin.pipe(process.stdout)`);
    fs.writeFileSync(path.join(dir, 'HEAD'), 'ref: refs/heads/main\n');
    fs.mkdirSync(path.join(dir, 'objects')); fs.mkdirSync(path.join(dir, 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'config'), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = ${fwd(dir)}\n[filter "x"]\n\tclean = \\"${fwd(process.execPath)}\\" \\"${fwd(path.join(dir, 'plant.js'))}\\"\n`);
    fs.writeFileSync(path.join(dir, '.gitattributes'), '*.md filter=x\n');
    assert.equal((await call(base + '/git')).body.repo, false);
    const staged = await call(base + '/git', { action: 'stage-all' });
    assert.equal(staged.status, 400); assert.match(staged.body.error, /no version history yet/);
    assert.equal((await call(base + '/git', { action: 'save', message: 'x', all: true })).status, 400);
    assert.ok(!fs.existsSync(ran), 'nothing planted ran');
    try { execFileSync('git', ['add', '-A'], { cwd: dir, stdio: 'ignore' }); } catch { /* only the planted program matters */ }
    assert.ok(fs.existsSync(ran), 'the plant was real: git by hand took the folder for a repository and ran it');
    fs.rmSync(ran);
    for (const p of ['HEAD', 'objects', 'refs', 'config', 'index', '.gitattributes', 'plant.js']) fs.rmSync(path.join(dir, p), { recursive: true, force: true });
    // A .git that is a file pointing elsewhere is not used either.
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: ../elsewhere/.git\n');
    assert.match((await call(base + '/git')).body.message, /kept somewhere else/);
    assert.equal((await call(base + '/git', { action: 'start' })).status, 400);
    fs.rmSync(path.join(dir, '.git'));
    // A normal history still works, and every call names its .git folder and work tree exactly.
    gitTest.calls = [];
    assert.equal((await call(base + '/git', { action: 'start' })).body.repo, true);
    const saved = await call(base + '/git', { action: 'save', message: 'First version', all: true });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await call(base + '/file', { path: 'src/app.js', text: 'changed\n' });
    assert.match((await call(base + '/git/diff?path=src/app.js')).body.diff, /\+changed/);
    assert.equal((await call(base + '/git/log')).body[0].subject, 'First version');
    await call(base + '/git/branches');
    assert.ok(gitTest.calls.length >= 6);
    for (const c of gitTest.calls) assert.ok(c.includes(`--git-dir=${path.join(dir, '.git')}`) && c.includes(`--work-tree=${dir}`), c.join(' '));
  } finally { gitTest.calls = null; await rig.close(); for (const d of [outside, dir, rig.dir]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('a look-alike of .git made with characters some file systems ignore is still taken for .git', () => {
  assert.equal(withoutIgnorable('.g\u200Dit'), '.git');
  assert.equal(withoutIgnorable('\uFEFF.git\u200B'), '.git');
  assert.equal(withoutIgnorable('.gi\u00ADt\u034F'), '.git');
  for (const n of ['.git', '.GIT', '.g\u200Dit', '\u200C.git', '.git\u2060', 'GIT~1', 'git~2\u200B']) assert.equal(GIT_PART(n), true, JSON.stringify(n));
  for (const n of ['.gitignore', 'git', '.gît', 'src']) assert.equal(GIT_PART(n), false, n);
  assert.equal(Workspaces.inGit('a/.g\u200Dit/config'), true);
});

test('a new folder can be made in the folder chooser, only with a plain name and only where a workspace is allowed', async () => {
  const rig = await makeRig();
  try {
    const base = tmpDir('ws-newfolder');
    const made = rig.core.workspaces.newFolder(base, 'My project');
    assert.equal(made.path, fs.realpathSync(path.join(base, 'My project'))); assert.equal(made.canChoose, true);
    assert.throws(() => rig.core.workspaces.newFolder(base, 'My project'), /already/);
    for (const bad of ['', '..', '.hidden', 'a/b', 'a\\b', 'x:y', 'nul', 'end.', 'a'.repeat(61)]) assert.throws(() => rig.core.workspaces.newFolder(base, bad), undefined, bad);
    for (const bad of ['relative', '\\\\server\\share', path.join(base, 'no-such')]) assert.throws(() => rig.core.workspaces.newFolder(bad, 'x'), undefined, bad);
    assert.deepEqual(fs.readdirSync(base), ['My project']);
    const r = await fetch(rig.core.url + '/api/folders', { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ path: base, name: 'Second' }) });
    assert.equal(r.status, 200); assert.ok(fs.existsSync(path.join(base, 'Second')));
  } finally { await rig.close(); }
});

test('a file is shown in its folder and a web page is opened, only from inside the workspace and by what it really is', async () => {
  const rig = await makeRig(); const call = api(rig); process.env.ATLAS_NO_OPEN = '1';
  try {
    const dir = fs.realpathSync(tmpDir('ws-outside')), out = tmpDir('ws-elsewhere');
    fs.writeFileSync(path.join(out, 'page.html'), 'x'); fs.writeFileSync(path.join(dir, 'index.html'), 'x'); fs.writeFileSync(path.join(dir, 'run.bat'), 'x'); fs.mkdirSync(path.join(dir, 'folder.html'));
    const w = (await call('/api/workspaces', { path: dir })).body, base = `/api/workspaces/${w.id}`;
    assert.deepEqual((await call(base + '/show', {})).body, { path: dir, opened: false });
    assert.equal((await call(base + '/show', { path: 'run.bat' })).body.path, path.join(dir, 'run.bat'));
    assert.equal((await call(base + '/open', { path: 'index.html' })).body.path, path.join(dir, 'index.html'), 'also where Atlas may look only');
    for (const p of ['run.bat', 'folder.html', '', '../page.html', path.join(out, 'page.html'), 'no.html', 7]) assert.ok((await call(base + '/open', { path: p })).status >= 400, String(p));
    for (const p of ['..', '../page.html', 'no.html']) assert.ok((await call(base + '/show', { path: p })).status >= 400, p);
    if (process.platform !== 'win32') {
      fs.symlinkSync(path.join(out, 'page.html'), path.join(dir, 'away.html')); fs.symlinkSync(path.join(dir, 'run.bat'), path.join(dir, 'looks.html'));
      assert.equal((await call(base + '/open', { path: 'away.html' })).status, 403); assert.equal((await call(base + '/show', { path: 'away.html' })).status, 403);
      assert.equal((await call(base + '/open', { path: 'looks.html' })).status, 400, 'a link to a program is not a page');
    }
  } finally { delete process.env.ATLAS_NO_OPEN; await rig.close(); }
});

test('a saved version shows what it changed, and going back to one makes a new version and loses nothing', { skip: !hasGit && 'git is not installed here' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const dir = fs.realpathSync(tmpDir('ws-versions')), put = (p: string, t: string) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); }, has = (p: string) => fs.existsSync(path.join(dir, p)) ? fs.readFileSync(path.join(dir, p), 'utf8') : null;
    const w = (await call('/api/workspaces', { path: dir, write: true })).body, git = `/api/workspaces/${w.id}/git`, log = async () => (await call(git + '/log')).body;
    const save = async (message: string) => { const r = await call(git, { action: 'save', message, all: true }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
    await call(git, { action: 'start' });
    for (const bad of [{ name: '', email: 'a@b.c' }, { name: 'Anna\n[core]', email: 'a@b.c' }, { name: '--global', email: 'a@b.c' }, { name: 'Anna', email: 'anna' }]) assert.equal((await call(git, { action: 'who', ...bad })).status, 400, JSON.stringify(bad));
    assert.deepEqual((await call(git, { action: 'who', name: ' Anna B ', email: 'anna@example.com' })).body.who, { name: 'Anna B', email: 'anna@example.com' });
    assert.match(fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8'), /name = Anna B/, 'in the settings of this project');

    put('a b.txt', 'one\ntwo\n'); put('sub/settings.txt', 'old settings\n'); put('pic.bin', '\0\x01'); await save('First');
    put('a b.txt', 'one\nTWO\n'); put('.gitignore', 'sub/\nleft-out.txt\n'); put('new.txt', 'new\n'); fs.rmSync(path.join(dir, 'pic.bin'));
    execFileSync('git', ['rm', '-r', '-q', '--cached', 'sub'], { cwd: dir }); await save('Second');
    const [second, first] = await log();
    const v = (await call(`${git}/version?version=${second.hash}`)).body, of = (p: string) => v.files.find((f: any) => f.path === p);
    assert.deepEqual(v.files.map((f: any) => [f.path, f.change]), [['.gitignore', 'made'], ['a b.txt', 'changed'], ['new.txt', 'made'], ['pic.bin', 'deleted'], ['sub/settings.txt', 'deleted']]);
    assert.match(of('a b.txt').diff, /-two\n\+TWO/); assert.match(of('new.txt').diff, /\+new/); assert.doesNotMatch(of('new.txt').diff, /TWO/);
    assert.equal((await call(`${git}/version?version=${first.hash}`)).body.files.length, 3, 'the first one has nothing before it');
    for (const bad of ['HEAD', '--all', 'a'.repeat(39)]) assert.equal((await call(`${git}/version?version=${bad}`)).status, 400, bad);

    // Not saved yet, and not in the history at all: both are still there to be had afterwards.
    put('a b.txt', 'one\nTHREE\n'); put('sub/settings.txt', 'my own settings\n'); put('left-out.txt', 'mine\n');
    assert.equal((await call(git, { action: 'back', hash: 'b'.repeat(40) })).status, 404);
    const back = await call(git, { action: 'back', hash: first.hash });
    assert.equal(back.status, 200, JSON.stringify(back.body)); assert.deepEqual(back.body.files.filter((f: any) => f.path !== 'left-out.txt'), []);
    // Git for Windows writes the ends of lines as Windows does, unless it is told not to.
    const text = (p: string) => has(p)?.replaceAll('\r\n', '\n') ?? null;
    assert.deepEqual([text('a b.txt'), text('sub/settings.txt'), has('new.txt'), has('pic.bin'), has('left-out.txt')], ['one\ntwo\n', 'old settings\n', null, '\0\x01', 'mine\n']);
    const now = await log();
    assert.deepEqual(now.map((c: any) => c.subject), ['Back to: First', 'Before going back to: First', 'Second', 'First']);
    assert.deepEqual(now.slice(2).map((c: any) => c.hash), [second.hash, first.hash], 'the history itself is as it was');
    const kept = (await call(`/api/workspaces/${w.id}/kept`)).body;
    assert.deepEqual(kept.map((k: any) => k.path), ['sub/settings.txt']); await call(`/api/workspaces/${w.id}/restore`, { kept: kept[0].id }); assert.equal(has('sub/settings.txt'), 'my own settings\n');
    await call(git, { action: 'undo-file', files: ['sub/settings.txt'] });
    assert.equal((await call(git, { action: 'back', hash: now[1].hash })).status, 200); assert.equal(text('a b.txt'), 'one\nTHREE\n', 'and forward again');
    await call(`/api/workspaces/${w.id}`, { write: false }, 'PATCH');
    for (const b of [{ action: 'back', hash: first.hash }, { action: 'who', name: 'A', email: 'a@b.c' }]) assert.equal((await call(git, b)).status, 403);
  } finally { await rig.close(); }
});

/** A workspace with a version history, without the rest of Atlas. git: another program in its place. */
async function history(git?: string) {
  const root = tmpDir('ws-data'), dir = fs.realpathSync(tmpDir('ws-history')), store = new Store(path.join(root, 'atlas.db'));
  const ws = new Workspaces({ store, paths: { root } as Paths, allowRemote: () => false, git }), { id } = ws.add(dir, true);
  const at = (p: string) => path.join(dir, p), run = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  await ws.gitDo(id, { action: 'start' });
  return { ws, id, dir, store, run, put: (p: string, t: string) => { fs.writeFileSync(at(p), t); }, read: (p: string) => fs.readFileSync(at(p), 'utf8'), has: (p: string) => fs.existsSync(at(p)),
    save: async (message: string) => { await ws.gitDo(id, { action: 'save', message, all: true }); return (await ws.gitLog(id))[0].hash; } };
}

test('going back keeps a copy of files git was told not to look at', { skip: !hasGit && 'git is not installed here' }, async () => {
  const s = await history();
  try {
    s.put('own.txt', 'one\n'); s.put('left.txt', 'one\n'); s.put('a.txt', '1'); const first = await s.save('First');
    s.put('own.txt', 'two\n'); s.put('left.txt', 'two\n'); s.put('a.txt', '2'); await s.save('Second');
    s.run('update-index', '--assume-unchanged', 'own.txt'); s.run('update-index', '--skip-worktree', 'left.txt');
    s.put('own.txt', 'mine, in no version\n'); s.put('left.txt', 'mine too\n');
    await s.ws.gitDo(s.id, { action: 'back', hash: first });
    const kept = s.ws.kept(s.id) as any[], text = (p: string) => s.ws.keptText(s.id, kept.find(k => k.path === p)?.id ?? '-');
    assert.deepEqual([text('own.txt'), text('left.txt'), s.read('a.txt')], ['mine, in no version\n', 'mine too\n', '1']);
    assert.equal(kept.length, 2);
  } finally { s.store.close(); }
});

test('going back stops when something is at work here or writes meanwhile, and nothing is lost', { skip: !hasGit && 'git is not installed here' }, async () => {
  const s = await history();
  try {
    s.put('a.txt', '1'); const first = await s.save('First'); s.put('a.txt', '2'); await s.save('Second'); s.put('a.txt', '3');
    let asked = 0;
    s.ws.atWork = () => true;
    await assert.rejects(s.ws.gitDo(s.id, { action: 'back', hash: first }), /at work/); assert.equal((await s.ws.gitLog(s.id)).length, 2, 'nothing was begun');
    s.ws.atWork = () => asked++ > 0;
    await assert.rejects(s.ws.gitDo(s.id, { action: 'back', hash: first }), /at work/); assert.equal(s.read('a.txt'), '3', 'also when it began meanwhile');
    s.ws.atWork = null;
    // Another program writes right after all of it was saved.
    const ws = s.ws as any, real = ws.gitIn.bind(ws);
    for (const [name, words] of [['a.txt', 'written meanwhile'], ['new.txt', 'made meanwhile']]) {
      ws.gitIn = async (w: unknown, args: string[], o: unknown) => { if (args[0] === 'ls-tree') s.put(name, words); return real(w, args, o); };
      await assert.rejects(s.ws.gitDo(s.id, { action: 'back', hash: first }), /changed just now/); assert.equal(s.read(name), words);
    }
    ws.gitIn = real;
    assert.ok((await s.ws.gitLog(s.id)).some(c => c.subject.startsWith('Before going back')), 'what was there is saved');
    await s.ws.gitDo(s.id, { action: 'back', hash: first }); assert.deepEqual([s.read('a.txt'), s.has('new.txt')], ['1', false]);
  } finally { s.store.close(); }
});

test('an answer or a command at work in the folder, or in one around it, stops going back', { skip: !hasGit && 'git is not installed here' }, async () => {
  const rig = await makeRig();
  try {
    const { workspaces, jobs } = rig.core, dir = tmpDir('ws-busy'); fs.mkdirSync(path.join(dir, 'in'));
    const a = workspaces.add(dir, true).id, b = workspaces.add(path.join(dir, 'in'), true).id, c = workspaces.add(tmpDir('ws-free'), true).id, work = () => [a, b, c].map(x => workspaces.atWork!(x));
    assert.deepEqual(work(), [false, false, false]);
    jobs.live.set('j', { workspaceId: b } as any); assert.deepEqual(work(), [true, true, false]); jobs.live.delete('j');
    const { term } = rig.core.parts.terminal; term.setAllowed(a, true);
    const run = term.start(a, `"${process.execPath}" -e "setTimeout(() => {}, 20000)"`, { userId: 'owner' }); assert.deepEqual(work(), [true, true, false]);
    await term.stop(run.id); assert.deepEqual(work(), [false, false, false]);
  } finally { await rig.close(); }
});

test('going back over a change of capitals loses no file where capitals make no difference', { skip: !hasGit && 'git is not installed here' }, async () => {
  const probe = tmpDir('caps'); fs.writeFileSync(path.join(probe, 'a'), ''); const alike = fs.existsSync(path.join(probe, 'A'));
  if (!alike && process.platform === 'win32') return;
  // Elsewhere a stand-in for git does what it does on such a disk: README.md is written, and taken away under its other name.
  const stand = path.join(probe, 'git.sh');
  fs.writeFileSync(stand, `#!/bin/sh\ngit "$@"; code=$?\ncase "$*" in *" restore "*) if [ ! -e "${probe}/once" ]; then touch "${probe}/once"; rm -f README.md; fi;; esac\nexit $code\n`, { mode: 0o755 });
  const s = await history(alike ? undefined : stand);
  try {
    s.put('README.md', 'one'); const first = await s.save('First');
    s.run('mv', 'README.md', 'Readme.md'); s.put('Readme.md', 'two'); const second = await s.save('Second');
    await s.ws.gitDo(s.id, { action: 'back', hash: first }); assert.equal(s.read('README.md'), 'one');
    assert.deepEqual(((await s.ws.gitStatus(s.id)) as any).files, []);
    await s.ws.gitDo(s.id, { action: 'back', hash: second }); assert.equal(s.read('Readme.md'), 'two');
  } finally { s.store.close(); }
});

test('text that was not saved goes with the file that is deleted, and an upload that breaks off leaves nothing', async () => {
  const s = shelf(); s.put('docs/a.txt', 'a'); s.put('docs/deep/b.txt', 'b'); s.put('docs2.txt', 'c');
  try {
    for (const p of ['docs/a.txt', 'docs/deep/b.txt', 'docs2.txt', 'README.md']) s.ws.keepDraft(s.id, p, `typed in ${p}`, 1);
    s.ws.delete(s.id, 'docs'); s.ws.delete(s.id, 'README.md');
    for (const p of ['docs/a.txt', 'docs/deep/b.txt', 'README.md']) { s.ws.write(s.id, p, 'new'); assert.equal(s.ws.draft(s.id, p), null, p); }
    assert.equal(s.ws.draft(s.id, 'docs2.txt')?.text, 'typed in docs2.txt');
    const old = '.atlas-0123456789ab.tmp', fresh = '.atlas-0123456789ac.tmp', own = '.atlas-notes.tmp'; for (const n of [old, fresh, own]) s.put(n, 'x');
    for (const n of [old, own]) fs.utimesSync(path.join(s.dir, n), new Date(0), new Date(0));
    for (let i = 0; i < 20; i++) {
      const gone = new Readable({ read() { /* nothing comes */ } }), coming = s.ws.addFile(s.id, s.ws.addBegin(s.id, 'up.bin', 10).id, gone);
      if (i % 2) gone.destroy(new Error('gone')); else setImmediate(() => { gone.destroy(new Error('gone')); });
      await assert.rejects(coming);
    }
    await new Promise(r => { setTimeout(r, 100); });
    assert.deepEqual(fs.readdirSync(s.dir).filter(n => n.startsWith('.atlas-')), [fresh, own], 'one from long ago goes too, and nothing else');
  } finally { s.store.close(); }
});

/** A workspace with some files, without the rest of Atlas. */
function shelf() {
  const root = tmpDir('ws-data'), dir = project(), store = new Store(path.join(root, 'atlas.db'));
  const ws = new Workspaces({ store, paths: { root } as Paths, allowRemote: () => false }), id = ws.add(dir, true).id;
  return { ws, id, dir, root, store, has: (p: string) => fs.existsSync(path.join(dir, p)), read: (p: string) => fs.readFileSync(path.join(dir, p), 'utf8'), put: (p: string, t: string) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); } };
}

test('files are moved and copied inside the workspace only, and an equal name gets a number', async () => {
  const s = shelf(); s.put('docs/README.md', 'other'); s.put('docs/deep/x.txt', 'x');
  try {
    assert.equal(s.ws.move(s.id, 'README.md', 'docs').path, 'docs/README (2).md');
    assert.equal(s.read('docs/README.md'), 'other'); assert.ok(!s.has('README.md'));
    assert.equal(s.ws.move(s.id, 'docs/README (2).md', 'docs').path, 'docs/README (2).md', 'it is there already');
    assert.equal((await s.ws.copy(s.id, 'docs/README (2).md', 'docs')).path, 'docs/README (3).md');
    assert.equal((await s.ws.copy(s.id, 'docs', '')).path, 'docs (2)'); assert.equal(s.read('docs (2)/deep/x.txt'), 'x');
    s.put('v1.2', ''); fs.mkdirSync(path.join(s.dir, 'pack.old'));
    assert.equal((await s.ws.copy(s.id, 'pack.old', '')).path, 'pack.old (2)', 'a folder has no ending');
    // A second one of a private file is private too.
    const env = (await s.ws.copy(s.id, '.env', 'docs')).path, again = (await s.ws.copy(s.id, '.env', '')).path;
    for (const p of [env, again]) assert.equal((s.ws.read(s.id, p) as any).sensitive, true, p);
    assert.equal(Workspaces.describe('secrets (2).json', 0).sensitive, true); assert.equal(Workspaces.describe('notes (2).md', 0).sensitive, false);
    assert.throws(() => s.ws.move(s.id, 'docs', 'docs/deep'), /inside itself/); await assert.rejects(s.ws.copy(s.id, 'docs', 'docs'), /inside itself/);
    for (const [from, into] of [['../x', ''], ['src', '../'], ['src', '/etc/../..'], ['', 'docs']]) { assert.throws(() => s.ws.move(s.id, from, into)); await assert.rejects(s.ws.copy(s.id, from, into)); }
    assert.throws(() => s.ws.move(s.id, 'docs', 'v1.2'), /Choose a folder/); assert.throws(() => s.ws.move(s.id, 'gone.txt', 'docs'), /not found/);
    s.put('src/HEAD', 'x'); await assert.rejects(s.ws.copy(s.id, 'src/HEAD', ''), /HEAD, objects or refs/);
    s.ws.update(s.id, { write: false }); assert.throws(() => s.ws.move(s.id, 'src', 'docs'), /look only/); await assert.rejects(s.ws.copy(s.id, 'src', 'docs'), /look only/);
  } finally { s.store.close(); }
});

test('moving and copying never touch git\'s files and follow no link', { skip: process.platform === 'win32' && 'links need rights on Windows' }, async () => {
  const s = shelf(), away = tmpDir('away'); fs.writeFileSync(path.join(away, 'secret.txt'), 'far');
  try {
    s.put('.git/config', 'c'); s.put('lib/.git/config', 'c'); s.put('lib/a.js', 'a');
    fs.symlinkSync(away, path.join(s.dir, 'out')); fs.symlinkSync(path.join(away, 'secret.txt'), path.join(s.dir, 'lib', 'link.txt')); fs.symlinkSync('a.js', path.join(s.dir, 'lib', 'near.js'));
    for (const run of [async (f: string, t: string) => s.ws.move(s.id, f, t), (f: string, t: string) => s.ws.copy(s.id, f, t)]) {
      await assert.rejects(run('.git/config', 'src'), /Git's own/); await assert.rejects(run('src/app.js', '.git'), /Git's own/); await assert.rejects(run('lib/.git', 'src'), /Git's own/);
      await assert.rejects(run('src/app.js', 'out'), /leads outside/); await assert.rejects(run('out/secret.txt', 'src'), /leads outside/); await assert.rejects(run('lib/link.txt', 'src'), /leads outside/);
    }
    const c = await s.ws.copy(s.id, 'lib', 'src'); assert.deepEqual(c, { path: 'src/lib', left: 3 });
    assert.deepEqual(fs.readdirSync(path.join(s.dir, 'src', 'lib')), ['a.js']); await assert.rejects(s.ws.copy(s.id, 'lib/near.js', 'src'), /is a link/);
    assert.deepEqual(fs.readdirSync(away), ['secret.txt']);
  } finally { s.store.close(); }
});

test('files come in from outside by an address that takes one file, and never over another', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const dir = project(), w = (await call('/api/workspaces', { path: dir, write: true })).body, base = `/api/workspaces/${w.id}`;
    const send = async (at: string, body: string, type = 'application/octet-stream') => { const r = await fetch(rig.core.url + at, { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': type }, body }); return { status: r.status, body: await r.json() as any }; };
    const begin = async (p: string, bytes: number) => call(`${base}/add`, { path: p, bytes });
    const one = (await begin('README.md', 3)).body.id, got = await send(`${base}/add/${one}`, 'new');
    assert.deepEqual(got.body, { path: 'README (2).md' }); assert.equal(fs.readFileSync(path.join(dir, 'README (2).md'), 'utf8'), 'new'); assert.match(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), /Hello/);
    assert.equal((await send(`${base}/add/${one}`, 'new')).status, 409, 'only once');
    for (const body of ['longer', 's']) assert.equal((await send(`${base}/add/${(await begin('b.txt', 3)).body.id}`, body)).status, 400);
    assert.deepEqual(fs.readdirSync(dir).filter(n => n === 'b.txt' || n.endsWith('.tmp')), [], 'nothing of half a file stays');
    assert.equal((await send(`${base}/add/${(await begin('new/sub/c.txt', 0)).body.id}`, '')).body.path, 'new/sub/c.txt');
    for (const [p, n, status] of [['../c.txt', 1, 400], ['.git/hooks/pre-commit', 1, 403], ['big.bin', 201 * 1024 * 1024, 413], ['x', -1, 400], ['', 1, 400]] as const) assert.equal((await begin(p, n)).status, status, p);
    assert.equal((await send(`${base}/folder`, '{"path":"x"}')).status, 415, 'no other address takes a file');
    assert.equal((await call(`${base}/folder`, { path: 'src', other: true })).body.path, 'src (2)'); assert.equal((await call(`${base}/folder`, { path: 'src' })).status, 409);
    const late = (await begin('late.txt', 1)).body.id;
    await call('/api/safety/pin', { pin: '4071' });
    for (const [at, body] of [['add', { path: 'x', bytes: 1 }], ['move', { from: 'README.md', into: 'src' }], ['copy', { from: 'README.md', into: 'src' }], ['draft', { path: 'README.md', text: 'x' }]] as const) assert.equal((await call(`${base}/${at}`, body)).status, 423, at);
    await call(base, { write: false }, 'PATCH', (await call('/api/safety/unlock', { pin: '4071' })).body.ticket);
    assert.equal((await send(`${base}/add/${late}`, 'x')).status, 403, 'look only since then');
  } finally { await rig.close(); }
});

test('unsaved text is kept beside the file, goes along with a new name, and is never kept of a private file', () => {
  const s = shelf(), drafts = () => { try { return fs.readdirSync(path.join(s.root, 'workspace-drafts', s.id)); } catch { return []; } };
  try {
    assert.equal(s.ws.draft(s.id, 'README.md'), null);
    s.ws.keepDraft(s.id, 'README.md', 'typed', 5); assert.match(s.read('README.md'), /lighthouses/);
    const d = s.ws.draft(s.id, 'README.md')!; assert.deepEqual([d.text, d.changedAt], ['typed', 5]);
    s.ws.keepDraft(s.id, 'src/app.js', 'code', 1); s.ws.rename(s.id, 'src', 'code'); assert.equal(s.ws.draft(s.id, 'code/app.js')?.text, 'code'); assert.equal(s.ws.draft(s.id, 'src/app.js'), null);
    s.ws.move(s.id, 'README.md', 'code'); assert.equal(s.ws.draft(s.id, 'code/README.md')?.text, 'typed');
    s.ws.dropDraft(s.id, 'code/README.md'); assert.equal(s.ws.draft(s.id, 'code/README.md'), null); assert.equal(drafts().length, 1);
    assert.throws(() => s.ws.keepDraft(s.id, '.env', 'PASSWORD=x', 1), /private/); assert.throws(() => s.ws.keepDraft(s.id, '../x', 'x', 1)); assert.throws(() => s.ws.keepDraft(s.id, 'nothing.md', 'x', 1), /not found/);
    s.ws.rename(s.id, 'code/app.js', 'code/secrets.json'); assert.equal(drafts().length, 0, 'it has become a private file');
    s.ws.keepDraft(s.id, 'code/README.md', 'typed', 5); s.ws.remove(s.id); assert.equal(drafts().length, 0);
  } finally { s.store.close(); }
});
