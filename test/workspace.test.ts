// Workspaces: folders the owner chose, their files, kept versions, and version history.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, tmpDir } from './helpers.ts';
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
    assert.deepEqual([has('a b.txt'), has('sub/settings.txt'), has('new.txt'), has('pic.bin'), has('left-out.txt')], ['one\ntwo\n', 'old settings\n', null, '\0\x01', 'mine\n']);
    const now = await log();
    assert.deepEqual(now.map((c: any) => c.subject), ['Back to: First', 'Before going back to: First', 'Second', 'First']);
    assert.deepEqual(now.slice(2).map((c: any) => c.hash), [second.hash, first.hash], 'the history itself is as it was');
    const kept = (await call(`/api/workspaces/${w.id}/kept`)).body;
    assert.deepEqual(kept.map((k: any) => k.path), ['sub/settings.txt']); await call(`/api/workspaces/${w.id}/restore`, { kept: kept[0].id }); assert.equal(has('sub/settings.txt'), 'my own settings\n');
    await call(git, { action: 'undo-file', files: ['sub/settings.txt'] });
    assert.equal((await call(git, { action: 'back', hash: now[1].hash })).status, 200); assert.equal(has('a b.txt'), 'one\nTHREE\n', 'and forward again');
    await call(`/api/workspaces/${w.id}`, { write: false }, 'PATCH');
    for (const b of [{ action: 'back', hash: first.hash }, { action: 'who', name: 'A', email: 'a@b.c' }]) assert.equal((await call(git, b)).status, 403);
  } finally { await rig.close(); }
});
